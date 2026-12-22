import { useCallback, useEffect, useRef, useState } from 'react';
import { normalizeErrorMessage } from '../services/api.ts';

export type LiveStreamStatus =
  | 'connecting'
  | 'live'
  | 'reconnecting'
  | 'offline'
  | 'closed';

export interface UseLiveStreamOptions {
  url: string | null;
  headers?: Record<string, string>;
  enabled?: boolean;
  stopOnEvents?: string[];
  onEvent: (event: string, data: any) => void;
}

export interface LiveStreamState {
  status: LiveStreamStatus;
  lastEventAt: number | null;
  fatal: { status: number; message: string } | null;
  reconnect: () => void;
}

const WATCHDOG_MS = 25000;

interface StreamSubscriber {
  deliver: (event: string, data: any) => void;
  setStatus: (status: LiveStreamStatus) => void;
  setLastEventAt: (at: number) => void;
  setFatal: (fatal: { status: number; message: string } | null) => void;
}

interface SharedStream {
  subscribers: Set<StreamSubscriber>;
  status: LiveStreamStatus;
  lastEventAt: number | null;
  fatal: { status: number; message: string } | null;
  hasSnapshot: boolean;
  lastSnapshot: any;
  started: boolean;
  stopped: boolean;
  start: () => void;
  stop: () => void;
}

const registry = new Map<string, SharedStream>();

function broadcastStatus(entry: SharedStream, status: LiveStreamStatus) {
  if (entry.status === status) return;
  entry.status = status;
  entry.subscribers.forEach(sub => sub.setStatus(status));
}

function broadcastEvent(entry: SharedStream, event: string, data: any) {
  if (event === 'snapshot') {
    entry.hasSnapshot = true;
    entry.lastSnapshot = data;
  }
  entry.lastEventAt = Date.now();
  const at = entry.lastEventAt;
  [...entry.subscribers].forEach(sub => {
    sub.setLastEventAt(at);
    sub.deliver(event, data);
  });
}

function broadcastFatal(entry: SharedStream, fatal: { status: number; message: string }) {
  entry.fatal = fatal;
  [...entry.subscribers].forEach(sub => sub.setFatal(fatal));
}

function createSharedStream(
  url: string,
  requestHeaders: Record<string, string>,
  stopEvents: Set<string>
): SharedStream {
  let cancelled = false;
  let terminated = false;
  let attempt = 0;
  let activeController: AbortController | null = null;
  let sleepTimer: number | null = null;
  let wakeSleep: (() => void) | null = null;
  let watchdogTimer: number | null = null;

  const clearWatchdog = () => {
    if (watchdogTimer !== null) {
      window.clearTimeout(watchdogTimer);
      watchdogTimer = null;
    }
  };

  const armWatchdog = (controller: AbortController) => {
    clearWatchdog();
    watchdogTimer = window.setTimeout(() => {
      controller.abort();
    }, WATCHDOG_MS);
  };

  const wake = () => {
    if (sleepTimer !== null) {
      window.clearTimeout(sleepTimer);
      sleepTimer = null;
    }
    if (wakeSleep) {
      const fn = wakeSleep;
      wakeSleep = null;
      fn();
    }
  };

  const sleep = (ms: number) =>
    new Promise<void>(resolve => {
      wakeSleep = resolve;
      sleepTimer = window.setTimeout(() => {
        sleepTimer = null;
        wakeSleep = null;
        resolve();
      }, ms);
    });

  const handleOffline = () => {
    activeController?.abort();
    wake();
  };
  const handleOnline = () => {
    wake();
  };
  const removeWindowListeners = () => {
    window.removeEventListener('offline', handleOffline);
    window.removeEventListener('online', handleOnline);
  };

  const entry: SharedStream = {
    subscribers: new Set(),
    status: 'connecting',
    lastEventAt: null,
    fatal: null,
    hasSnapshot: false,
    lastSnapshot: undefined,
    started: false,
    stopped: false,
    start: () => {},
    stop: () => {},
  };

  const run = async () => {
    while (!cancelled && !terminated) {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        broadcastStatus(entry, 'offline');
        await sleep(1500);
        continue;
      }

      const controller = new AbortController();
      activeController = controller;
      try {
        const res = await fetch(url, {
          method: 'GET',
          headers: {
            Accept: 'text/event-stream',
            ...requestHeaders,
          },
          signal: controller.signal,
          cache: 'no-store',
        });

        if (!res.ok || !res.body) {
          const fallback = 'Không thể kết nối kênh trực tiếp';
          let rawDetail: unknown = null;
          try {
            const body = await res.json();
            const raw = body?.detail ?? body?.error;
            if (typeof raw === 'string' && raw.trim()) rawDetail = raw;
            else if (Array.isArray(raw) && raw[0]?.msg) rawDetail = String(raw[0].msg);
          } catch {
            // Ignore non-JSON error body.
          }
          const message = normalizeErrorMessage(rawDetail, fallback, res.status);
          console.error('[live-stream] Kết nối kênh trực tiếp thất bại:', {
            url,
            status: res.status,
            statusText: res.statusText,
            detail: rawDetail,
          });
          if (res.status === 401 || res.status === 403 || res.status === 404) {
            terminated = true;
            removeWindowListeners();
            broadcastFatal(entry, { status: res.status, message });
            broadcastStatus(entry, 'closed');
            return;
          }
          throw new Error(message);
        }

        attempt = 0;
        broadcastStatus(entry, 'live');
        entry.lastEventAt = Date.now();
        const connectedAt = entry.lastEventAt;
        entry.subscribers.forEach(sub => sub.setLastEventAt(connectedAt));
        armWatchdog(controller);

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!cancelled && !terminated) {
          const { value, done } = await reader.read();
          if (done) break;
          armWatchdog(controller);
          buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
          let sepIndex = buffer.indexOf('\n\n');
          while (sepIndex !== -1) {
            const block = buffer.slice(0, sepIndex);
            buffer = buffer.slice(sepIndex + 2);
            sepIndex = buffer.indexOf('\n\n');
            if (!block.trim()) continue;

            let eventName = 'message';
            const dataLines: string[] = [];
            let hasField = false;
            for (const line of block.split('\n')) {
              if (line.startsWith(':')) {
                hasField = true;
                continue;
              }
              if (line.startsWith('event:')) {
                eventName = line.slice(6).trim() || 'message';
                hasField = true;
              } else if (line.startsWith('data:')) {
                dataLines.push(line.slice(5).replace(/^ /, ''));
                hasField = true;
              }
            }
            if (!hasField) continue;

            if (dataLines.length > 0) {
              let parsed: any = null;
              try {
                parsed = JSON.parse(dataLines.join('\n'));
              } catch {
                parsed = null;
              }
              if (parsed !== null) {
                broadcastEvent(entry, eventName, parsed);
                if (stopEvents.has(eventName)) {
                  terminated = true;
                  removeWindowListeners();
                  broadcastStatus(entry, 'closed');
                  try {
                    await reader.cancel();
                  } catch {
                    // Ignore cancel errors.
                  }
                  break;
                }
              }
            }
          }
        }

        if (!terminated) {
          throw new Error('Kết nối trực tiếp đã đóng');
        }
      } catch {
        if (cancelled || terminated) return;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          broadcastStatus(entry, 'offline');
        } else {
          broadcastStatus(entry, 'reconnecting');
        }
      } finally {
        clearWatchdog();
        if (activeController === controller) activeController = null;
      }

      if (cancelled || terminated) return;
      attempt += 1;
      broadcastStatus(
        entry,
        typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'reconnecting'
      );
      await sleep(Math.min(5000, 1000 * attempt));
    }
  };

  entry.start = () => {
    if (entry.started || entry.stopped) return;
    entry.started = true;
    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    entry.status = 'connecting';
    void run();
  };

  entry.stop = () => {
    if (entry.stopped) return;
    entry.stopped = true;
    cancelled = true;
    clearWatchdog();
    wake();
    activeController?.abort();
    removeWindowListeners();
  };

  return entry;
}

export function useLiveStream({
  url,
  headers,
  enabled = true,
  stopOnEvents = ['expired', 'access_revoked'],
  onEvent,
}: UseLiveStreamOptions): LiveStreamState {
  const [status, setStatus] = useState<LiveStreamStatus>(
    enabled && url ? 'connecting' : 'closed'
  );
  const [lastEventAt, setLastEventAt] = useState<number | null>(null);
  const [fatal, setFatal] = useState<{ status: number; message: string } | null>(null);
  const [nonce, setNonce] = useState(0);

  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  const headersKey = JSON.stringify(headers || {});
  const stopKey = stopOnEvents.join(',');

  const reconnect = useCallback(() => {
    setFatal(null);
    setNonce(n => n + 1);
  }, []);

  useEffect(() => {
    if (!enabled || !url) {
      setStatus('closed');
      return;
    }

    const key = `${url}|${headersKey}|${stopKey}`;
    let entry = registry.get(key);
    if (!entry) {
      const requestHeaders = JSON.parse(headersKey) as Record<string, string>;
      const stopEvents = new Set(stopKey.split(',').filter(Boolean));
      entry = createSharedStream(url, requestHeaders, stopEvents);
      registry.set(key, entry);
    }

    const subscriber: StreamSubscriber = {
      deliver: (event, data) => onEventRef.current(event, data),
      setStatus,
      setLastEventAt,
      setFatal,
    };
    entry.subscribers.add(subscriber);
    setFatal(entry.fatal);
    setLastEventAt(entry.lastEventAt);
    setStatus(entry.status);
    if (entry.hasSnapshot) {
      subscriber.deliver('snapshot', entry.lastSnapshot);
    }
    entry.start();

    return () => {
      const current = registry.get(key);
      if (!current) return;
      current.subscribers.delete(subscriber);
      if (current.subscribers.size === 0) {
        current.stop();
        registry.delete(key);
      }
    };
  }, [url, enabled, headersKey, stopKey, nonce]);

  return { status, lastEventAt, fatal, reconnect };
}
