import { IS_TEST_BUILD, SITE } from '../config/site.ts';

export type SharedAnalyticsEvent =
  | 'page_view'
  | 'cta_click'
  | 'tool_use'
  | 'game_start'
  | 'game_complete'
  | 'signup'
  | 'lead_submit'
  | 'affiliate_click';

interface TrackOptions {
  screen?: string;
  metadata?: Record<string, unknown>;
}

const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] as const;
const VISITOR_KEY = 'varena_visitor_id';
const SESSION_KEY = 'varena_session_id';
const UTM_STORE_KEY = 'varena_utm';
const ANALYTICS_ENDPOINT = '/api/v1/analytics/events';

function randomId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function readStored(storage: 'local' | 'session', key: string): string | null {
  try {
    const target = storage === 'local' ? window.localStorage : window.sessionStorage;
    return target.getItem(key);
  } catch {
    return null;
  }
}

function writeStored(storage: 'local' | 'session', key: string, value: string): void {
  try {
    const target = storage === 'local' ? window.localStorage : window.sessionStorage;
    target.setItem(key, value);
  } catch {
    // Storage can be blocked; analytics still works without persistence.
  }
}

function stableId(storage: 'local' | 'session', key: string): string {
  const existing = readStored(storage, key);
  if (existing) return existing;
  const created = randomId();
  writeStored(storage, key, created);
  return created;
}

function captureUtm(): Partial<Record<(typeof UTM_KEYS)[number], string>> {
  const params = new URLSearchParams(window.location.search);
  let stored: Record<string, string> = {};
  const rawStored = readStored('session', UTM_STORE_KEY);
  if (rawStored) {
    try {
      const parsed = JSON.parse(rawStored);
      if (parsed && typeof parsed === 'object') stored = parsed;
    } catch {
      stored = {};
    }
  }
  let changed = false;
  for (const key of UTM_KEYS) {
    const value = params.get(key);
    if (value) {
      stored[key] = value.slice(0, 128);
      changed = true;
    }
  }
  if (changed) {
    writeStored('session', UTM_STORE_KEY, JSON.stringify(stored));
  }
  return stored;
}

function deviceClass(): 'desktop' | 'mobile' | 'tablet' | 'unknown' {
  if (typeof window === 'undefined') return 'unknown';
  const width = window.innerWidth;
  if (!width) return 'unknown';
  if (width < 768) return 'mobile';
  if (width < 1024) return 'tablet';
  return 'desktop';
}

let lastPageViewKey = '';

export function trackPageView(screen: string): void {
  const page = window.location.pathname || '/';
  const key = `${page}|${screen}`;
  if (lastPageViewKey === key) return;
  lastPageViewKey = key;
  trackEvent('page_view', { screen });
}

export function trackEvent(eventName: SharedAnalyticsEvent, options: TrackOptions = {}): void {
  if (typeof window === 'undefined') return;
  const eventId = randomId();
  const utm = captureUtm();
  const payload: Record<string, unknown> = {
    eventId,
    eventName,
    serviceKey: SITE.serviceKey,
    page: window.location.pathname || '/',
    screen: options.screen,
    source: 'web',
    channel: 'web',
    deviceClass: deviceClass(),
    timestamp: new Date().toISOString(),
    sessionId: stableId('session', SESSION_KEY),
    visitorId: stableId('local', VISITOR_KEY),
    metadata: options.metadata,
    ...utm,
  };
  if (IS_TEST_BUILD) payload.test = true;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Idempotency-Key': eventId,
  };
  if (IS_TEST_BUILD) headers['X-Varena-Test'] = '1';

  void fetch(ANALYTICS_ENDPOINT, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    keepalive: true,
  }).catch(() => {
    // Analytics is best-effort and must never break the user flow.
  });
}
