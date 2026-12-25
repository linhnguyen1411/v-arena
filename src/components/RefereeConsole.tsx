import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  Clock,
  Radio,
  RotateCcw,
  Trophy,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { api, getAuthHeaders, type LiveAuth } from '../services/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useClub } from '../context/ClubContext.tsx';
import { useLiveStream } from '../hooks/useLiveStream.ts';
import type { LiveHistoryEvent, LiveSnapshot } from '../types/index.ts';
import {
  activeHistoryPoints,
  buildOptimisticView,
  finalizePreview,
  formatPeriodLabel,
  formatStateScore,
  reconcilePendingWithSnapshot,
  type LiveAction,
  type PendingLiveEvent,
} from '../utils/liveRules.ts';

interface RefereeConsoleProps {
  mode: 'referee' | 'admin' | 'account';
  token?: string;
  clubId?: number;
  liveId?: number;
}

const STREAM_STOP_EVENTS = ['expired', 'access_revoked'];

function makeEventId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `evt-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function readStoredQueue(key: string): PendingLiveEvent[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const items: PendingLiveEvent[] = [];
    for (const entry of parsed) {
      if (!entry || typeof entry !== 'object') continue;
      const eventId = String(entry.eventId || '');
      const action = String(entry.action || '');
      const sideRaw = entry.side;
      const side = sideRaw === 1 || sideRaw === 2 ? (sideRaw as 1 | 2) : null;
      const clientTimestamp = String(entry.clientTimestamp || '');
      if (!eventId) continue;
      if (!['increment', 'decrement', 'undo', 'next_period'].includes(action)) continue;
      if ((action === 'increment' || action === 'decrement') && side === null) continue;
      items.push({
        eventId,
        action: action as LiveAction,
        side: action === 'increment' || action === 'decrement' ? side : null,
        clientTimestamp: clientTimestamp || new Date().toISOString(),
      });
    }
    return items.slice(0, 200);
  } catch {
    return [];
  }
}

function formatTime(value: string | null | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value).slice(11, 19);
  return date.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function actionLabel(event: LiveHistoryEvent, team1Name: string, team2Name: string): string {
  if (event.action === 'increment' || event.action === 'decrement') {
    const teamName = event.side === 1 ? team1Name : team2Name;
    return `${event.action === 'increment' ? '+1' : '-1'} ${teamName}`;
  }
  if (event.action === 'undo') return 'Hoàn tác điểm vừa bấm';
  if (event.action === 'next_period') return 'Sang ván/set mới';
  if (event.action === 'finalize') return 'Chốt kết quả';
  return event.action;
}

export const RefereeConsole: React.FC<RefereeConsoleProps> = ({
  mode,
  token,
  clubId,
  liveId,
}) => {
  const { getAuthTokenForClub, isAdminOfClub } = useAuth();
  const { clubs } = useClub();

  const adminToken = mode === 'admin' && clubId ? getAuthTokenForClub(clubId) : undefined;
  const isAdminReady =
    mode === 'admin'
      ? Boolean(clubId && liveId && adminToken && isAdminOfClub(clubId))
      : mode === 'account'
        ? Boolean(liveId && token)
        : Boolean(token);

  const auth: LiveAuth = useMemo(() => {
    if (mode === 'referee') return { refereeToken: token || '' };
    if (mode === 'account') return { refereeSession: token || '' };
    return { token: adminToken || '' };
  }, [mode, token, adminToken]);
  const authRef = useRef<LiveAuth>(auth);
  authRef.current = auth;

  const [snapshot, setSnapshot] = useState<LiveSnapshot | null>(null);
  const snapshotRef = useRef<LiveSnapshot | null>(null);
  const [pending, setPending] = useState<PendingLiveEvent[]>([]);
  const pendingRef = useRef<PendingLiveEvent[]>([]);
  const queueKeyRef = useRef<string | null>(null);
  const liveIdRef = useRef<number | null>(mode === 'admin' ? liveId || null : null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [expiredMessage, setExpiredMessage] = useState<string | null>(null);
  const terminatedRef = useRef(false);
  const [terminated, setTerminated] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [finalizePanelOpen, setFinalizePanelOpen] = useState(false);
  const [finalizeEventId, setFinalizeEventId] = useState<string | null>(null);
  const [finalizeSubmitting, setFinalizeSubmitting] = useState(false);
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));

  const flushingRef = useRef(false);
  const flushRetryTimerRef = useRef<number | null>(null);
  const flushPendingRef = useRef<(() => Promise<void>) | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (flushRetryTimerRef.current !== null) {
        window.clearTimeout(flushRetryTimerRef.current);
        flushRetryTimerRef.current = null;
      }
    };
  }, []);

  const persistQueue = useCallback((items: PendingLiveEvent[]) => {
    const key = queueKeyRef.current;
    if (!key) return;
    try {
      if (items.length === 0) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(items));
    } catch {
      // Ignore storage errors.
    }
  }, []);

  const updatePending = useCallback(
    (next: PendingLiveEvent[]) => {
      pendingRef.current = next;
      setPending(next);
      persistQueue(next);
    },
    [persistQueue]
  );

  const setupQueue = useCallback((targetLiveId: number, actorKey: string) => {
    const key = `varena:liveQueue:${targetLiveId}:${actorKey}`;
    if (queueKeyRef.current === key) return;
    queueKeyRef.current = key;
    const stored = readStoredQueue(key);
    pendingRef.current = stored;
    setPending(stored);
  }, []);

  const applySnapshot = useCallback(
    (next: LiveSnapshot) => {
      const current = snapshotRef.current;
      if (current) {
        if (next.id !== current.id) return;
        if (next.seq < current.seq) {
          // Still reconcile ack'd events if the incoming snapshot is only slightly stale.
          const filtered = reconcilePendingWithSnapshot(pendingRef.current, current);
          if (filtered.length !== pendingRef.current.length) updatePending(filtered);
          return;
        }
      }
      const merged: LiveSnapshot =
        next.referee || !current?.referee ? next : { ...next, referee: current.referee };
      snapshotRef.current = merged;
      liveIdRef.current = merged.id;
      setSnapshot(merged);
      if (merged.status !== 'live') {
        if (pendingRef.current.length > 0) updatePending([]);
      } else {
        const filtered = reconcilePendingWithSnapshot(pendingRef.current, merged);
        if (filtered.length !== pendingRef.current.length) updatePending(filtered);
      }
    },
    [updatePending]
  );

  useEffect(() => {
    if (!isAdminReady && mode === 'admin') {
      setLoading(false);
      return;
    }
    if (mode === 'referee' && !token) {
      setLoading(false);
      setLoadError('Thiếu mã trọng tài trong đường dẫn.');
      return;
    }
    if (mode === 'account' && !token) {
      setLoading(false);
      setLoadError('Thiếu phiên đăng nhập trọng tài. Vui lòng đăng nhập lại.');
      return;
    }
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setExpiredMessage(null);
    setActionError(null);
    setFinalizePanelOpen(false);
    setFinalizeEventId(null);
    terminatedRef.current = false;
    setTerminated(false);
    setSnapshot(null);
    snapshotRef.current = null;

    const load = async () => {
      try {
        let snap: LiveSnapshot;
        if (mode === 'referee') {
          snap = await api.getRefereeMe(token as string);
          if (cancelled) return;
          liveIdRef.current = snap.id;
          setupQueue(snap.id, `ref${snap.referee?.id ?? 'x'}`);
        } else if (mode === 'account') {
          liveIdRef.current = liveId || null;
          snap = await api.getLive(liveId as number, { refereeSession: token as string });
          if (cancelled) return;
          const accountKey = snap.referee?.accountId ?? snap.referee?.id ?? 'x';
          setupQueue(snap.id, `acct${accountKey}`);
        } else {
          liveIdRef.current = liveId || null;
          if (clubId && liveId) setupQueue(liveId, `admin${clubId}`);
          snap = await api.getLive(liveId as number, { token: adminToken as string });
          if (cancelled) return;
          if (clubId && snap.clubId !== clubId) {
            setLoadError('Bạn không có quyền Admin của câu lạc bộ sở hữu trận đấu này.');
            return;
          }
        }
        if (cancelled) return;
        applySnapshot(snap);
        if (snap.status === 'finalized') {
          setExpiredMessage('Trận đấu đã được chốt kết quả.');
        } else if (snap.status === 'cancelled') {
          setExpiredMessage('Trận đấu trực tiếp đã bị hủy.');
        }
      } catch (err: any) {
        if (cancelled) return;
        const status = err?.status;
        const message = err?.message || 'Không thể tải trận đấu trực tiếp.';
        if (status === 401 || status === 403 || status === 404) {
          if (mode === 'referee' || mode === 'account') {
            terminatedRef.current = true;
            setTerminated(true);
            setExpiredMessage(message);
          } else {
            setLoadError(message);
          }
        } else {
          setLoadError(message);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [
    mode,
    token,
    clubId,
    liveId,
    adminToken,
    isAdminReady,
    reloadKey,
    applySnapshot,
    setupQueue,
  ]);

  const streamUrl =
    !loading && snapshot && snapshot.status === 'live' && !terminated
      ? `/api/live/${snapshot.id}/stream`
      : null;
  const streamHeaders = useMemo(() => {
    if (mode === 'referee') return { 'X-Referee-Token': token || '' };
    if (mode === 'account') return { 'X-Referee-Session': token || '' };
    return getAuthHeaders(adminToken);
  }, [mode, token, adminToken]);

  const stream = useLiveStream({
    url: streamUrl,
    headers: streamHeaders,
    enabled: Boolean(streamUrl && !terminated),
    stopOnEvents: STREAM_STOP_EVENTS,
    onEvent: (event, data) => {
      if (event === 'snapshot' || event === 'live_update') {
        if (data && typeof data === 'object') {
          applySnapshot(data as LiveSnapshot);
          void flushPendingRef.current?.();
        }
        return;
      }
      if (event === 'expired') {
        terminatedRef.current = true;
        setTerminated(true);
        const message = data?.message || 'Mã trọng tài đã hết hiệu lực.';
        setExpiredMessage(message);
        if (pendingRef.current.length > 0) updatePending([]);
        return;
      }
      if (event === 'access_revoked') {
        terminatedRef.current = true;
        setTerminated(true);
        setExpiredMessage(data?.message || 'Không còn quyền truy cập trận đấu này.');
        if (pendingRef.current.length > 0) updatePending([]);
      }
    },
  });

  const flushPending = useCallback(async () => {
    if (flushingRef.current) return;
    const targetLiveId = liveIdRef.current;
    if (!targetLiveId) return;
    flushingRef.current = true;
    if (flushRetryTimerRef.current !== null) {
      window.clearTimeout(flushRetryTimerRef.current);
      flushRetryTimerRef.current = null;
    }
    try {
      while (pendingRef.current.length > 0) {
        if (terminatedRef.current) break;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) break;
        const snap = snapshotRef.current;
        if (!snap || snap.status !== 'live') break;
        const item = pendingRef.current[0];
        try {
          const res = await api.postLiveEvent(
            targetLiveId,
            {
              eventId: item.eventId,
              action: item.action,
              side: item.side,
              clientTimestamp: item.clientTimestamp,
            },
            authRef.current
          );
          applySnapshot(res);
          updatePending(pendingRef.current.filter(p => p.eventId !== item.eventId));
          setActionError(null);
        } catch (err: any) {
          if (!mountedRef.current) break;
          const status = err?.status;
          const message = err?.message || 'Không thể ghi điểm.';
          if (status === 409) {
            setActionError(message);
            try {
              const fresh = await api.getLive(targetLiveId, authRef.current);
              applySnapshot(fresh);
              if (fresh.status !== 'live') {
                terminatedRef.current = true;
                setTerminated(true);
                setExpiredMessage(
                  fresh.status === 'finalized'
                    ? 'Trận đấu đã được chốt kết quả.'
                    : 'Trận đấu trực tiếp đã bị hủy.'
                );
                updatePending([]);
              }
            } catch {
              // Keep existing snapshot; error already shown.
            }
            break;
          }
          if (status === 400) {
            setActionError(message);
            updatePending(pendingRef.current.filter(p => p.eventId !== item.eventId));
            try {
              const fresh = await api.getLive(targetLiveId, authRef.current);
              applySnapshot(fresh);
            } catch {
              // Ignore refresh failure.
            }
            continue;
          }
          if (status === 401 || status === 403 || status === 404) {
            terminatedRef.current = true;
            setTerminated(true);
            setExpiredMessage(message);
            updatePending([]);
            break;
          }
          setActionError(
            'Chưa gửi được điểm lên máy chủ. Điểm vẫn được lưu trên máy và sẽ tự đồng bộ khi có mạng.'
          );
          if (typeof navigator === 'undefined' || navigator.onLine !== false) {
            flushRetryTimerRef.current = window.setTimeout(() => {
              flushRetryTimerRef.current = null;
              void flushPendingRef.current?.();
            }, 3000);
          }
          break;
        }
      }
    } finally {
      flushingRef.current = false;
    }
  }, [applySnapshot, updatePending]);
  flushPendingRef.current = flushPending;

  useEffect(() => {
    if (stream.status === 'live') {
      void flushPending();
    }
  }, [stream.status, flushPending]);

  useEffect(() => {
    const handleOnline = () => {
      setOnline(true);
      void flushPending();
    };
    const handleOffline = () => setOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [flushPending]);

  const view = useMemo(() => {
    if (!snapshot) return null;
    return buildOptimisticView(snapshot, pending);
  }, [snapshot, pending]);

  const myRefereeId = snapshot?.referee?.id;
  const myAccountId = snapshot?.referee?.accountId ?? snapshot?.referee?.id;
  const controllerInfo = snapshot?.controller ?? null;
  const activeController = controllerInfo && controllerInfo.active ? controllerInfo : null;
  const controllerBlocked =
    (mode === 'referee' || mode === 'account') &&
    Boolean(
      activeController &&
        (activeController.isAdmin ||
          (mode === 'account'
            ? activeController.accountId !== myAccountId
            : activeController.refereeId !== myRefereeId))
    );

  const isLive = snapshot?.status === 'live' && !terminated && !expiredMessage;

  const enqueueEvent = useCallback(
    (action: LiveAction, side: 1 | 2 | null = null) => {
      const snap = snapshotRef.current;
      const currentView = snap ? buildOptimisticView(snap, pendingRef.current) : null;
      if (!snap || snap.status !== 'live' || terminatedRef.current || !currentView) return;
      if (controllerBlocked) return;
      if (finalizePanelOpen || finalizeSubmitting) return;

      if (action === 'increment' || action === 'decrement') {
        if (side !== 1 && side !== 2) return;
        const current = currentView.state.periods[currentView.state.currentPeriod] || [0, 0];
        if (action === 'decrement' && current[side - 1] <= 0) return;
        if (
          action === 'increment' &&
          (currentView.evaluation.finishSuggested ||
            currentView.evaluation.periodWinnerSide !== null)
        ) {
          return;
        }
      }
      if (action === 'undo' && !currentView.undoAvailable) return;
      if (action === 'next_period' && !currentView.evaluation.periodSuggested) return;

      const item: PendingLiveEvent = {
        eventId: makeEventId(),
        action,
        side: action === 'increment' || action === 'decrement' ? side : null,
        clientTimestamp: new Date().toISOString(),
      };
      updatePending([...pendingRef.current, item]);
      setActionError(null);
      void flushPending();
    },
    [controllerBlocked, finalizePanelOpen, finalizeSubmitting, updatePending, flushPending]
  );

  const openFinalizePanel = () => {
    if (!isLive || controllerBlocked) return;
    setFinalizeEventId(makeEventId());
    setFinalizePanelOpen(true);
    setActionError(null);
  };

  const handleConfirmFinalize = async () => {
    const targetLiveId = liveIdRef.current;
    const snap = snapshotRef.current;
    if (!targetLiveId || !snap || finalizeSubmitting) return;
    setFinalizeSubmitting(true);
    setActionError(null);
    try {
      if (pendingRef.current.length > 0) {
        await flushPending();
      }
      if (pendingRef.current.length > 0) {
        setActionError('Còn điểm chưa đồng bộ lên máy chủ. Vui lòng chờ có mạng rồi thử chốt lại.');
        return;
      }
      const freshSnap = snapshotRef.current;
      if (!freshSnap || freshSnap.status !== 'live') {
        setFinalizePanelOpen(false);
        return;
      }
      const preview = finalizePreview(freshSnap.state, freshSnap.rules);
      if (!preview.ok) {
        setActionError(preview.error);
        return;
      }
      const eventId = finalizeEventId || makeEventId();
      if (!finalizeEventId) setFinalizeEventId(eventId);
      const res = await api.finalizeLive(
        targetLiveId,
        { confirm: true, eventId, clientTimestamp: new Date().toISOString() },
        authRef.current
      );
      applySnapshot(res);
      setFinalizePanelOpen(false);
      setFinalizeEventId(null);
      setExpiredMessage('Đã chốt tỉ số — trận đấu kết thúc.');
    } catch (err: any) {
      const status = err?.status;
      const message = err?.message || 'Không thể chốt kết quả trận đấu.';
      if (status === 401 || status === 403 || status === 404) {
        terminatedRef.current = true;
        setTerminated(true);
        setExpiredMessage(message);
        setFinalizePanelOpen(false);
      } else if (status === 409) {
        setActionError(message);
        try {
          const fresh = await api.getLive(targetLiveId, authRef.current);
          applySnapshot(fresh);
        } catch {
          // Ignore refresh failure.
        }
      } else {
        setActionError(message);
      }
    } finally {
      setFinalizeSubmitting(false);
    }
  };

  const clubSlug = snapshot?.clubSlug || clubs.find(c => c.id === clubId)?.slug || '';
  const backClubUrl = clubSlug ? `/${clubSlug}` : '/';
  const liveViewUrl = snapshot ? `/live/${snapshot.id}?club=${snapshot.clubId}` : '#';
  const refereeTournamentUrl = snapshot?.tournamentId
    ? `/referee/tournament/${snapshot.tournamentId}`
    : '/referee';
  const backUrl = mode === 'account' ? refereeTournamentUrl : backClubUrl;
  const backLabel = mode === 'account' ? 'Về giải đấu' : 'Về trang CLB';
  const headerBackUrl = mode === 'account' ? refereeTournamentUrl : liveViewUrl;
  const consoleRoleLabel =
    mode === 'admin' ? 'Trọng tài Admin' : mode === 'account' ? 'Trọng tài' : 'Bàn trọng tài';

  if (mode === 'admin' && !isAdminReady) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-2xl border border-slate-800 bg-slate-900 p-6 text-center space-y-4">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-400 flex items-center justify-center">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <h1 className="font-display text-xl font-extrabold uppercase text-white">
            Cần Quyền Admin CLB
          </h1>
          <p className="text-sm text-slate-400">
            Trang trọng tài dành cho Admin cần đăng nhập tài khoản Admin của câu lạc bộ trên thiết bị
            này. Trọng tài được phân công hãy mở link mời của giải để đăng nhập.
          </p>
          <a
            href={backUrl}
            className="inline-flex items-center justify-center gap-2 w-full py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm font-black transition"
          >
            <ChevronLeft className="w-4 h-4" />
            {backLabel}
          </a>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
        <div className="flex flex-col items-center gap-3">
          <div className="w-10 h-10 rounded-full border-4 border-emerald-500/20 border-t-emerald-500 animate-spin" />
          <p className="text-sm text-slate-400">Đang tải bàn trọng tài…</p>
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-2xl border border-rose-500/30 bg-slate-900 p-6 text-center space-y-4">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-rose-500/15 border border-rose-500/30 text-rose-400 flex items-center justify-center">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <h1 className="font-display text-xl font-extrabold uppercase text-white">
            Không Thể Mở Bàn Trọng Tài
          </h1>
          <p className="text-sm text-rose-300" data-testid="live-load-error">
            {loadError}
          </p>
          <div className="flex flex-col sm:flex-row gap-2">
            <button
              type="button"
              onClick={() => setReloadKey(k => k + 1)}
              className="flex-1 py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 text-sm font-bold transition cursor-pointer"
            >
              Thử lại
            </button>
            <a
              href={backUrl}
              className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm font-black transition"
            >
              <ChevronLeft className="w-4 h-4" />
              {backLabel}
            </a>
          </div>
        </div>
      </div>
    );
  }

  if (!snapshot || !view) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
        <p className="text-sm text-slate-400">Không có dữ liệu trận đấu.</p>
      </div>
    );
  }

  if (snapshot.status === 'finalized') {
    const winnerName =
      snapshot.finalWinnerSide === 1
        ? snapshot.team1Name
        : snapshot.finalWinnerSide === 2
          ? snapshot.team2Name
          : null;
    return (
      <div
        className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4"
        data-testid="live-finalized-screen"
      >
        <div className="max-w-lg w-full rounded-2xl border border-emerald-500/30 bg-slate-900 p-6 text-center space-y-4 shadow-2xl">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center">
            <Trophy className="w-7 h-7" />
          </div>
          <div className="space-y-1">
            <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-emerald-400">
              Đã Chốt Kết Quả
            </p>
            <h1 className="font-display text-2xl font-extrabold uppercase text-white">
              {snapshot.title || 'Trận đấu'}
            </h1>
            <p className="text-xs text-slate-400">{snapshot.rules.label}</p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div
              className={`rounded-xl border p-3 ${
                snapshot.finalWinnerSide === 1
                  ? 'border-emerald-500/60 bg-emerald-500/10'
                  : 'border-slate-800 bg-slate-950/60'
              }`}
            >
              <p className="text-sm font-bold text-slate-200 break-words">{snapshot.team1Name}</p>
            </div>
            <div
              className={`rounded-xl border p-3 ${
                snapshot.finalWinnerSide === 2
                  ? 'border-emerald-500/60 bg-emerald-500/10'
                  : 'border-slate-800 bg-slate-950/60'
              }`}
            >
              <p className="text-sm font-bold text-slate-200 break-words">{snapshot.team2Name}</p>
            </div>
          </div>
          <p
            className="font-display text-5xl font-black tabular-nums text-white"
            data-testid="live-final-score"
          >
            {snapshot.finalScore || formatStateScore(snapshot.state)}
          </p>
          {winnerName && (
            <p className="text-sm font-bold text-emerald-400">Đội thắng: {winnerName}</p>
          )}
          <p className="text-xs text-slate-400">
            {snapshot.finalizedBy ? `Chốt bởi ${snapshot.finalizedBy}` : 'Đã chốt kết quả'}
            {snapshot.finalizedAt ? ` lúc ${formatTime(snapshot.finalizedAt)}` : ''}. Kết quả đã được
            ghi vào {snapshot.kind === 'tournament' ? 'giải đấu' : 'sổ trận CLB'}.
          </p>
          <div className="flex flex-col sm:flex-row gap-2 pt-1">
            <a
              href={liveViewUrl}
              className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm font-black transition"
            >
              Xem trang trận đấu
            </a>
            <a
              href={backUrl}
              className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 text-sm font-bold transition"
            >
              {backLabel}
            </a>
          </div>
        </div>
      </div>
    );
  }

  if (snapshot.status === 'cancelled') {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-2xl border border-slate-800 bg-slate-900 p-6 text-center space-y-4">
          <h1 className="font-display text-xl font-extrabold uppercase text-white">
            Trận Đấu Đã Bị Hủy
          </h1>
          <p className="text-sm text-slate-400">
            {mode === 'account'
              ? 'Trận đấu trực tiếp này đã bị Admin CLB hủy.'
              : 'Admin CLB đã hủy phiên nhập tỉ số trực tiếp này.'}
          </p>
          <a
            href={backUrl}
            className="inline-flex items-center justify-center gap-1.5 w-full py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 text-sm font-bold transition"
          >
            <ChevronLeft className="w-4 h-4" />
            {backLabel}
          </a>
        </div>
      </div>
    );
  }

  if (terminated && expiredMessage) {
    return (
      <div
        className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4"
        data-testid="live-expired-screen"
      >
        <div className="max-w-md w-full rounded-2xl border border-amber-500/30 bg-slate-900 p-6 text-center space-y-4">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-400 flex items-center justify-center">
            <Clock className="w-6 h-6" />
          </div>
          <h1 className="font-display text-xl font-extrabold uppercase text-white">
            {mode === 'account' ? 'Phiên Trọng Tài Hết Hiệu Lực' : 'Mã Trọng Tài Hết Hiệu Lực'}
          </h1>
          <p className="text-sm text-amber-200" data-testid="live-expired-message">
            {expiredMessage}
          </p>
          <div className="flex flex-col sm:flex-row gap-2">
            <a
              href={liveViewUrl}
              className="flex-1 inline-flex items-center justify-center py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm font-black transition"
            >
              Xem trang trận đấu
            </a>
            <a
              href={backUrl}
              className="flex-1 inline-flex items-center justify-center py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 text-sm font-bold transition"
            >
              {backLabel}
            </a>
          </div>
        </div>
      </div>
    );
  }

  const rules = snapshot.rules;
  const maxPeriods = Math.max(1, (rules.setsToWin || 1) * 2 - 1);
  const nextPeriodExists =
    view.state.currentPeriod + 1 < maxPeriods && !view.evaluation.finishSuggested;
  const currentPeriodLabel = formatPeriodLabel(view.state.currentPeriod, rules);
  const periodsCount = view.state.periods.length;
  const currentScores = view.state.periods[view.state.currentPeriod] || [0, 0];
  const periodDecided =
    view.evaluation.finishSuggested || view.evaluation.periodWinnerSide !== null;
  const controlsDisabled =
    !isLive || controllerBlocked || finalizePanelOpen || finalizeSubmitting;
  const scoreLocked = controlsDisabled || periodDecided;
  const connectionLive = stream.status === 'live' && online;
  const connectionState = !online || stream.status === 'offline'
    ? 'offline'
    : stream.status === 'live'
      ? 'live'
      : stream.status === 'connecting'
        ? 'connecting'
        : 'reconnecting';
  const finalizePreviewResult = finalizePreview(view.state, rules);
  const finishScoreLine = finalizePreviewResult.ok ? finalizePreviewResult.scoreText : '';
  const winnerSidePreview = finalizePreviewResult.ok ? finalizePreviewResult.winnerSide : null;
  const historyList = snapshot.history || [];
  const historyPoints = activeHistoryPoints(snapshot.history);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 pb-10">
      <header className="sticky top-0 z-20 border-b border-slate-800 bg-slate-950/95 backdrop-blur">
        <div className="max-w-3xl mx-auto px-3 py-3 flex items-center gap-2">
          <a
            href={headerBackUrl}
            className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 hover:text-white"
            title={mode === 'account' ? 'Về giải đấu' : 'Trang xem trận đấu'}
          >
            <ChevronLeft className="w-5 h-5" />
          </a>
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-emerald-400">
              {consoleRoleLabel}
              {snapshot.referee?.name ? ` · ${snapshot.referee.name}` : ''}
            </p>
            <h1 className="text-sm sm:text-base font-extrabold text-white truncate">
              {snapshot.title || 'Trận đấu trực tiếp'}
            </h1>
          </div>
          <div
            className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-[11px] font-black uppercase tracking-wide border ${
              connectionState === 'live'
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : connectionState === 'offline'
                  ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                  : 'bg-amber-500/15 border-amber-500/40 text-amber-300'
            }`}
            data-testid="live-connection"
            data-status={connectionState}
          >
            {connectionState === 'live' ? (
              <Wifi className="w-3.5 h-3.5" />
            ) : (
              <WifiOff className="w-3.5 h-3.5" />
            )}
            {connectionState === 'live'
              ? 'Trực tiếp'
              : connectionState === 'offline'
                ? 'Mất mạng'
                : connectionState === 'connecting'
                  ? 'Đang kết nối'
                  : 'Đang nối lại'}
          </div>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-3 py-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
          <span className="font-semibold text-slate-300">
            {snapshot.kind === 'tournament' && snapshot.tournamentName
              ? `${snapshot.tournamentName} · `
              : ''}
            {rules.label}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-800 bg-slate-900 px-2.5 py-1 text-[11px] font-bold text-slate-300">
            <Radio className="w-3.5 h-3.5 text-emerald-400" />
            {currentPeriodLabel}
            {periodsCount > 1 ? ` · ${periodsCount} ván/set` : ''}
          </span>
        </div>

        {pending.length > 0 && (
          <div
            className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-200 flex items-center justify-between gap-2"
            data-testid="live-queue-count"
          >
            <span>
              Đang chờ đồng bộ {pending.length} thao tác điểm{pending.length > 1 ? '' : ''} — không tắt
              trang, hệ thống sẽ tự gửi khi có mạng.
            </span>
            <button
              type="button"
              onClick={() => void flushPending()}
              className="shrink-0 rounded-lg border border-amber-500/40 px-2 py-1 text-[11px] font-black text-amber-100 hover:bg-amber-500/20 cursor-pointer"
            >
              Gửi lại
            </button>
          </div>
        )}

        {controllerBlocked && (
          <div
            className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-xs font-semibold text-amber-200 flex items-start gap-2"
            data-testid="live-controller"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              Trận đang do{' '}
              <strong className="text-amber-100">
                {activeController?.label || 'người điều khiển khác'}
              </strong>{' '}
              điều khiển. Bạn chưa thể bấm điểm — vui lòng chờ hoặc nhờ Admin CLB nhường quyền điều
              khiển trận.
            </span>
          </div>
        )}

        {actionError && (
          <div
            className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2.5 text-xs font-semibold text-rose-200 flex items-start justify-between gap-2"
            data-testid="live-action-error"
          >
            <span className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              {actionError}
            </span>
            <button
              type="button"
              onClick={() => setActionError(null)}
              className="shrink-0 p-1 rounded-lg hover:bg-rose-500/20 cursor-pointer"
              aria-label="Đóng thông báo"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2 sm:gap-3">
          {([1, 2] as const).map(side => {
            const teamName = side === 1 ? snapshot.team1Name : snapshot.team2Name;
            const sideScore = currentScores[side - 1] ?? 0;
            const isSuggestedWinner =
              view.evaluation.finishSuggested &&
              view.evaluation.suggestedWinnerSide === side;
            return (
              <section
                key={side}
                className={`rounded-2xl border p-2.5 sm:p-3 space-y-2 ${
                  isSuggestedWinner
                    ? 'border-emerald-500/50 bg-emerald-500/5'
                    : 'border-slate-800 bg-slate-900'
                }`}
              >
                <div className="min-h-[44px] flex items-center justify-center text-center">
                  <h2 className="text-base sm:text-xl font-extrabold text-white leading-tight break-words">
                    {teamName}
                  </h2>
                </div>
                <div
                  className="text-center font-display text-6xl sm:text-7xl font-black tabular-nums leading-none py-1 text-white"
                  data-testid={`live-score-${side}`}
                >
                  {sideScore}
                </div>
                <div className="grid grid-cols-1 gap-2">
                  <button
                    type="button"
                    disabled={scoreLocked}
                    onClick={() => enqueueEvent('increment', side)}
                    className="h-[72px] sm:h-20 rounded-2xl bg-emerald-500 hover:bg-emerald-400 active:scale-[0.98] text-slate-950 font-black text-2xl inline-flex items-center justify-center disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer shadow-lg shadow-emerald-500/20"
                    data-testid={`live-plus-${side}`}
                  >
                    +1
                  </button>
                  <button
                    type="button"
                    disabled={controlsDisabled || sideScore <= 0}
                    onClick={() => enqueueEvent('decrement', side)}
                    className="h-14 sm:h-16 rounded-2xl bg-slate-800 hover:bg-slate-700 active:scale-[0.98] border border-slate-700 text-slate-100 font-black text-xl inline-flex items-center justify-center disabled:opacity-35 disabled:cursor-not-allowed transition cursor-pointer"
                    data-testid={`live-minus-${side}`}
                  >
                    -1
                  </button>
                </div>
              </section>
            );
          })}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={controlsDisabled || !view.undoAvailable}
            onClick={() => enqueueEvent('undo')}
            className="h-12 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-sm font-black text-slate-100 inline-flex items-center justify-center gap-2 disabled:opacity-35 disabled:cursor-not-allowed transition cursor-pointer"
            data-testid="live-undo"
          >
            <RotateCcw className="w-4 h-4" />
            Hoàn tác điểm
          </button>
          {nextPeriodExists ? (
            <button
              type="button"
              disabled={controlsDisabled || !view.evaluation.periodSuggested}
              onClick={() => enqueueEvent('next_period')}
              className="h-12 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-sm font-black text-slate-100 inline-flex items-center justify-center gap-2 disabled:opacity-35 disabled:cursor-not-allowed transition cursor-pointer"
              data-testid="live-next-period"
            >
              <Check className="w-4 h-4" />
              Sang {formatPeriodLabel(view.state.currentPeriod + 1, rules).toLowerCase()}
            </button>
          ) : (
            <button
              type="button"
              disabled={controlsDisabled || !view.evaluation.canFinalize}
              onClick={openFinalizePanel}
              className="h-12 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm font-black inline-flex items-center justify-center gap-2 disabled:opacity-35 disabled:cursor-not-allowed transition cursor-pointer shadow-lg shadow-emerald-500/20"
              data-testid="live-finalize"
            >
              <Trophy className="w-4 h-4" />
              Kết Thúc Trận
            </button>
          )}
        </div>

        {(periodsCount > 1 || rules.setsToWin > 1) && (
          <div className="rounded-xl border border-slate-800 bg-slate-900 px-3 py-2.5 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-400">
              <span>Diễn biến ván/set</span>
              {rules.setsToWin > 1 && (
                <span className="text-emerald-300" data-testid="live-sets-won">
                  Thắng ván: {view.evaluation.setsWon[0]} - {view.evaluation.setsWon[1]}
                </span>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {view.state.periods.map(([a, b], idx) => (
                <span
                  key={idx}
                  className={`rounded-lg border px-2 py-1 text-xs font-bold tabular-nums ${
                    idx === view.state.currentPeriod
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                      : 'border-slate-800 bg-slate-950/60 text-slate-300'
                  }`}
                >
                  {formatPeriodLabel(idx, rules)}: {a}-{b}
                </span>
              ))}
            </div>
          </div>
        )}

        {isLive &&
          !finalizePanelOpen &&
          view.evaluation.periodWinnerSide !== null &&
          !view.evaluation.finishSuggested && (
            <div
              className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-xs font-semibold text-amber-200 flex items-start gap-2"
              data-testid="live-period-ended"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                {formatPeriodLabel(view.state.currentPeriod, rules)} đã kết thúc theo luật. Nút
                +1 đã khóa để tránh vượt điểm trần —{' '}
                {nextPeriodExists
                  ? `nhấn “Sang ${formatPeriodLabel(view.state.currentPeriod + 1, rules).toLowerCase()}” để tiếp tục.`
                  : 'nhấn “Kết Thúc Trận” để chốt kết quả.'}{' '}
                Nếu nhập nhầm, dùng “-1” hoặc “Hoàn tác điểm”.
              </span>
            </div>
          )}

        {isLive && view.evaluation.finishSuggested && !finalizePanelOpen && (
          <div
            className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-3 space-y-2"
            data-testid="live-finish-suggestion"
          >
            <div className="flex items-start gap-2 text-sm font-bold text-emerald-200">
              <Trophy className="w-5 h-5 shrink-0 mt-0.5" />
              <span>
                Đã đạt điều kiện kết thúc theo luật ({rules.label}).{' '}
                {view.evaluation.suggestedWinnerSide === 1
                  ? snapshot.team1Name
                  : view.evaluation.suggestedWinnerSide === 2
                    ? snapshot.team2Name
                    : 'Một bên'}{' '}
                đang thắng. Nhấn “Kết Thúc Trận” để chốt tỉ số và kết thúc trận.
              </span>
            </div>
          </div>
        )}

        {isLive && nextPeriodExists && !finalizePanelOpen && (
          <div className="flex justify-end">
            <button
              type="button"
              disabled={controlsDisabled || !view.evaluation.canFinalize}
              onClick={openFinalizePanel}
              className="text-xs font-bold text-slate-400 hover:text-slate-200 underline underline-offset-2 disabled:opacity-40 disabled:no-underline cursor-pointer"
              data-testid="live-finalize-manual"
            >
              Chốt tỉ số thủ công
            </button>
          </div>
        )}

        {finalizePanelOpen && (
          <div
            className="rounded-2xl border border-emerald-500/50 bg-slate-900 p-4 space-y-3 shadow-2xl"
            data-testid="live-finalize-panel"
          >
            <h3 className="font-display text-lg font-extrabold uppercase text-white flex items-center gap-2">
              <Trophy className="w-5 h-5 text-emerald-400" />
              Xác Nhận Chốt Tỉ Số & Kết Thúc Trận
            </h3>
            {finalizePreviewResult.ok ? (
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-center space-y-1">
                <p className="text-xs text-slate-400">
                  {snapshot.team1Name} vs {snapshot.team2Name}
                </p>
                <p className="font-display text-4xl font-black text-white tabular-nums">
                  {finishScoreLine}
                </p>
                <p className="text-sm font-bold text-emerald-300">
                  Đội thắng:{' '}
                  {winnerSidePreview === 1 ? snapshot.team1Name : snapshot.team2Name}
                </p>
                {!view.evaluation.finishSuggested && (
                  <p className="text-[11px] font-semibold text-amber-300 pt-1">
                    Chưa đạt điều kiện thắng theo luật — chốt thủ công sẽ ghi nhận tỉ số hiện tại.
                  </p>
                )}
              </div>
            ) : (
              <p className="text-sm font-semibold text-rose-300">{finalizePreviewResult.error}</p>
            )}
            <p className="text-xs text-slate-400">
              Sau khi xác nhận, kết quả sẽ được ghi chính thức vào{' '}
              {snapshot.kind === 'tournament'
                ? 'bảng xếp hạng và nhánh đấu loại trực tiếp của giải.'
                : 'sổ trận và báo cáo quỹ của CLB.'}{' '}
              Trước khi xác nhận, tỉ số trực tiếp không ảnh hưởng bảng xếp hạng.
            </p>
            {pending.length > 0 && (
              <p className="text-xs font-semibold text-amber-300">
                Còn {pending.length} thao tác điểm chưa đồng bộ — hệ thống sẽ tự gửi trước khi chốt.
              </p>
            )}
            {actionError && (
              <p className="text-xs font-semibold text-rose-300" data-testid="live-finalize-error">
                {actionError}
              </p>
            )}
            <div className="flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                disabled={finalizeSubmitting}
                onClick={() => {
                  setFinalizePanelOpen(false);
                  setFinalizeEventId(null);
                  setActionError(null);
                }}
                className="flex-1 h-11 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 text-sm font-bold disabled:opacity-40 cursor-pointer"
                data-testid="live-finalize-cancel"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={finalizeSubmitting || !finalizePreviewResult.ok}
                onClick={() => void handleConfirmFinalize()}
                className="flex-1 h-11 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm font-black inline-flex items-center justify-center gap-2 disabled:opacity-40 cursor-pointer"
                data-testid="live-finalize-confirm"
              >
                <Check className="w-4 h-4" />
                {finalizeSubmitting ? 'Đang chốt…' : 'Chốt Tỉ Số & Kết Thúc'}
              </button>
            </div>
          </div>
        )}

        <section className="rounded-2xl border border-slate-800 bg-slate-900 p-3 space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Lịch sử điểm ({historyList.length})
            </h3>
            <span className="text-[11px] text-slate-500">
              {mode === 'admin' ? 'Admin CLB' : snapshot.referee?.name || 'Trọng tài'}
            </span>
          </div>
          {historyList.length === 0 ? (
            <p className="text-xs text-slate-500" data-testid="live-history-empty">
              Chưa có thao tác điểm nào.
            </p>
          ) : (
            <ul className="space-y-1.5 max-h-72 overflow-y-auto pr-1" data-testid="live-history">
              {historyList.slice(0, 40).map(evt => (
                <li
                  key={evt.seq}
                  className={`rounded-lg border px-2.5 py-2 text-xs ${
                    evt.undone
                      ? 'border-slate-800/60 bg-slate-950/30 text-slate-500'
                      : 'border-slate-800 bg-slate-950/60 text-slate-200'
                  }`}
                  data-testid={`live-history-row-${evt.eventId}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold">
                      #{evt.seq} · {actionLabel(evt, snapshot.team1Name, snapshot.team2Name)}
                      {evt.undone ? ' (đã hoàn tác)' : ''}
                    </span>
                    <span className="shrink-0 text-[10px] text-slate-500 tabular-nums">
                      {formatTime(evt.createdAt)}
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-center justify-between gap-2 text-[11px]">
                    <span className="truncate">{evt.actorName}</span>
                    <span className="shrink-0 font-mono tabular-nums text-slate-400">
                      {formatStateScore(evt.before)} → {formatStateScore(evt.after)}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <p className="text-[10px] text-slate-500">
            Máy chủ là nguồn dữ liệu duy nhất; {historyPoints.length} điểm đang có hiệu lực.
          </p>
        </section>
      </main>
    </div>
  );
};
