import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Clock,
  Lock,
  Radio,
  Trophy,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { api, getAuthHeaders, type LiveAuth } from '../services/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useClub } from '../context/ClubContext.tsx';
import { useLiveStream } from '../hooks/useLiveStream.ts';
import type { LiveSnapshot } from '../types/index.ts';
import { formatPeriodLabel, formatStateScore } from '../utils/liveRules.ts';

interface LiveMatchPageProps {
  liveId: number;
}

const STREAM_STOP_EVENTS = ['expired', 'access_revoked'];

function formatDateTime(value: string | null | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value).replace('T', ' ').slice(0, 16);
  return date.toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

export const LiveMatchPage: React.FC<LiveMatchPageProps> = ({ liveId }) => {
  const { getAccessTokenForClub } = useAuth();
  const { clubs } = useClub();
  const clubParamId = useMemo(() => {
    const raw = new URLSearchParams(window.location.search).get('club');
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }, []);

  const [snapshot, setSnapshot] = useState<LiveSnapshot | null>(null);
  const snapshotRef = useRef<LiveSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; status?: number } | null>(null);
  const [revokedMessage, setRevokedMessage] = useState<string | null>(null);
  const [expiredMessage, setExpiredMessage] = useState<string | null>(null);
  const [usedToken, setUsedToken] = useState<string | undefined>(undefined);
  const [reloadKey, setReloadKey] = useState(0);
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));

  const applySnapshot = useCallback((next: LiveSnapshot) => {
    const current = snapshotRef.current;
    if (current) {
      if (next.id !== current.id) return;
      if (next.seq < current.seq) return;
    }
    snapshotRef.current = next;
    setSnapshot(next);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setRevokedMessage(null);
    setExpiredMessage(null);
    setSnapshot(null);
    snapshotRef.current = null;
    setUsedToken(undefined);

    const load = async () => {
      const token = clubParamId ? getAccessTokenForClub(clubParamId) : undefined;
      const attempts: { auth: LiveAuth; token?: string }[] = [];
      if (token) attempts.push({ auth: { token }, token });
      attempts.push({ auth: {} });
      let lastError: any = null;
      for (const attempt of attempts) {
        try {
          const snap = await api.getLive(liveId, attempt.auth);
          if (cancelled) return;
          setUsedToken(attempt.token);
          applySnapshot(snap);
          if (snap.status === 'finalized') setExpiredMessage(null);
          setLoading(false);
          return;
        } catch (err: any) {
          lastError = err;
          if (err?.status === 401 || err?.status === 403) continue;
          break;
        }
      }
      if (cancelled) return;
      const status = lastError?.status;
      setError({
        status,
        message: lastError?.message || 'Không thể tải trận đấu trực tiếp.',
      });
      setLoading(false);
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [liveId, clubParamId, getAccessTokenForClub, reloadKey, applySnapshot]);

  useEffect(() => {
    const handleOnline = () => setOnline(true);
    const handleOffline = () => setOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const streamHeaders = useMemo(() => (usedToken ? getAuthHeaders(usedToken) : {}), [usedToken]);
  const shouldStream = Boolean(
    snapshot && snapshot.status === 'live' && !revokedMessage && !expiredMessage
  );
  const streamUrl = shouldStream ? `/api/live/${liveId}/stream` : null;

  const stream = useLiveStream({
    url: streamUrl,
    headers: streamHeaders,
    enabled: shouldStream,
    stopOnEvents: STREAM_STOP_EVENTS,
    onEvent: (event, data) => {
      if (event === 'snapshot' || event === 'live_update') {
        if (data && typeof data === 'object') applySnapshot(data as LiveSnapshot);
        return;
      }
      if (event === 'access_revoked') {
        setRevokedMessage(
          data?.message || 'CLB đã tắt chế độ công khai tỉ số trực tiếp cho trận này.'
        );
        return;
      }
      if (event === 'expired') {
        setExpiredMessage(data?.message || 'Trận đấu trực tiếp không còn tồn tại.');
      }
    },
  });

  useEffect(() => {
    if (stream.fatal) {
      if (stream.fatal.status === 401 || stream.fatal.status === 403) {
        setRevokedMessage(stream.fatal.message);
      } else {
        setError({ status: stream.fatal.status, message: stream.fatal.message });
      }
    }
  }, [stream.fatal]);

  const clubSlugFromParam = useMemo(() => {
    if (clubParamId) {
      const found = clubs.find(c => c.id === clubParamId);
      if (found) return found.slug;
    }
    return snapshot?.clubSlug || '';
  }, [clubs, clubParamId, snapshot?.clubSlug]);

  const clubUrl = clubSlugFromParam ? `/${clubSlugFromParam}?tab=tournaments` : '/';

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
        <div className="flex flex-col items-center gap-3">
          <div className="w-10 h-10 rounded-full border-4 border-emerald-500/20 border-t-emerald-500 animate-spin" />
          <p className="text-sm text-slate-400">Đang tải tỉ số trực tiếp…</p>
        </div>
      </div>
    );
  }

  if (error) {
    const needsAuth = error.status === 401 || error.status === 403;
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-2xl border border-slate-800 bg-slate-900 p-6 text-center space-y-4 shadow-2xl">
          <div
            className={`w-12 h-12 mx-auto rounded-2xl flex items-center justify-center border ${
              needsAuth
                ? 'bg-amber-500/15 border-amber-500/30 text-amber-400'
                : 'bg-rose-500/15 border-rose-500/30 text-rose-400'
            }`}
          >
            {needsAuth ? <Lock className="w-6 h-6" /> : <AlertTriangle className="w-6 h-6" />}
          </div>
          <h1 className="font-display text-xl font-extrabold uppercase text-white">
            {needsAuth ? 'Cần Mật Khẩu CLB' : 'Không Thể Xem Trận Đấu'}
          </h1>
          <p
            className={`text-sm ${needsAuth ? 'text-amber-200' : 'text-rose-200'}`}
            data-testid="live-page-error"
          >
            {needsAuth
              ? 'Trận đấu này chưa bật công khai tỉ số. Vui lòng vào trang câu lạc bộ và nhập mật khẩu xem CLB để theo dõi, hoặc liên hệ Admin CLB.'
              : error.message}
          </p>
          <div className="flex flex-col sm:flex-row gap-2">
            <a
              href={clubUrl}
              className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm font-black transition"
            >
              <ArrowLeft className="w-4 h-4" />
              Vào trang CLB
            </a>
            {!needsAuth && (
              <button
                type="button"
                onClick={() => setReloadKey(k => k + 1)}
                className="flex-1 py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 text-sm font-bold transition cursor-pointer"
              >
                Thử lại
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (!snapshot) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
        <p className="text-sm text-slate-400">Không có dữ liệu trận đấu.</p>
      </div>
    );
  }

  const isFinalized = snapshot.status === 'finalized';
  const isCancelled = snapshot.status === 'cancelled';
  const isLiveStatus = snapshot.status === 'live';
  const connectionLive = stream.status === 'live' && online && !revokedMessage && !expiredMessage;
  const stale = isLiveStatus && !connectionLive;
  const connectionState = !online || stream.status === 'offline'
    ? 'offline'
    : stream.status === 'live'
      ? 'live'
      : stream.status === 'connecting'
        ? 'connecting'
        : 'reconnecting';

  const periods = snapshot.state.periods;
  const currentPeriod = snapshot.state.currentPeriod;
  const currentScores = periods[currentPeriod] || [0, 0];
  const rules = snapshot.rules;

  const badgeText = revokedMessage
    ? 'ĐÃ ẨN CÔNG KHAI'
    : isCancelled
      ? 'ĐÃ HỦY'
      : isFinalized
        ? 'ĐÃ KẾT THÚC'
        : connectionLive
          ? 'ĐANG THI ĐẤU'
          : 'MẤT KẾT NỐI';

  const badgeClasses = revokedMessage
    ? 'bg-slate-800 border-slate-700 text-slate-300'
    : isCancelled
      ? 'bg-slate-800 border-slate-700 text-slate-300'
      : isFinalized
        ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
        : connectionLive
          ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
          : 'bg-amber-500/15 border-amber-500/40 text-amber-300';

  const displayScore1 = revokedMessage ? snapshot.score.team1 : currentScores[0];
  const displayScore2 = revokedMessage ? snapshot.score.team2 : currentScores[1];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="sticky top-0 z-20 border-b border-slate-800 bg-slate-950/95 backdrop-blur">
        <div className="max-w-3xl mx-auto px-3 py-3 flex items-center gap-2">
          <a
            href={clubUrl}
            className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 hover:text-white"
            title="Về trang câu lạc bộ"
          >
            <ArrowLeft className="w-5 h-5" />
          </a>
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-emerald-400 truncate">
              {snapshot.clubName || 'V-ARENA'}
              {snapshot.tournamentName ? ` · ${snapshot.tournamentName}` : ''}
            </p>
            <h1 className="text-sm sm:text-base font-extrabold text-white truncate">
              {snapshot.title || 'Trận đấu trực tiếp'}
            </h1>
            {snapshot.courtName && (
              <p
                className="text-[11px] font-bold text-sky-300 truncate"
                data-testid="live-court-name"
              >
                {snapshot.courtName}
              </p>
            )}
          </div>
          <div
            className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-[11px] font-black uppercase tracking-wide border ${badgeClasses} ${
              isLiveStatus && connectionLive && !revokedMessage ? 'animate-pulse' : ''
            }`}
            data-testid="live-badge"
          >
            {isLiveStatus && connectionLive && !revokedMessage ? (
              <Radio className="w-3.5 h-3.5" />
            ) : (
              <Clock className="w-3.5 h-3.5" />
            )}
            {badgeText}
          </div>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-3 py-4 space-y-3">
        {stale && !revokedMessage && !expiredMessage && (
          <div
            className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-xs font-semibold text-amber-200 flex items-start gap-2"
            data-testid="live-stale-warning"
          >
            {connectionState === 'offline' ? (
              <WifiOff className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span>
              {connectionState === 'offline'
                ? 'Thiết bị đang mất mạng. Tỉ số bên dưới có thể chưa phải mới nhất — hệ thống sẽ tự nối lại và cập nhật khi có mạng.'
                : 'Đang mất kết nối tới máy chủ, đang thử nối lại… Tỉ số bên dưới có thể chưa được cập nhật mới nhất.'}
            </span>
          </div>
        )}

        {revokedMessage && (
          <div
            className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-xs font-semibold text-amber-200"
            data-testid="live-revoked"
          >
            {revokedMessage} Bạn vẫn có thể vào trang CLB và nhập mật khẩu để tiếp tục theo dõi.
          </div>
        )}

        {expiredMessage && (
          <div
            className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-2.5 text-xs font-semibold text-slate-300"
            data-testid="live-expired"
          >
            {expiredMessage}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
          <span className="font-semibold text-slate-300">{rules.label}</span>
          {isLiveStatus && !revokedMessage && !expiredMessage && (
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-[11px] font-bold border ${
                connectionLive
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
              }`}
              data-testid="live-connection"
              data-status={connectionLive ? 'live' : connectionState}
            >
              {connectionLive ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
              {connectionLive
                ? 'Kênh trực tiếp đang mở'
                : connectionState === 'offline'
                  ? 'Mất mạng'
                  : 'Đang kết nối lại'}
            </span>
          )}
        </div>

        <section className="rounded-3xl border border-slate-800 bg-gradient-to-b from-slate-900 to-slate-950 p-4 sm:p-6 shadow-2xl">
          <div className="grid grid-cols-2 gap-3 sm:gap-4">
            {([1, 2] as const).map(side => {
              const teamName = side === 1 ? snapshot.team1Name : snapshot.team2Name;
              const score = side === 1 ? displayScore1 : displayScore2;
              const isWinner =
                (isFinalized && snapshot.finalWinnerSide === side) ||
                (isLiveStatus &&
                  connectionLive &&
                  snapshot.evaluation.finishSuggested &&
                  snapshot.evaluation.suggestedWinnerSide === side);
              return (
                <div key={side} className="text-center space-y-2">
                  <div
                    className={`mx-auto rounded-xl border px-2 py-1.5 min-h-[44px] flex items-center justify-center ${
                      isWinner
                        ? 'border-emerald-500/50 bg-emerald-500/10'
                        : 'border-slate-800 bg-slate-950/50'
                    }`}
                  >
                    <h2 className="text-sm sm:text-lg font-extrabold text-white leading-tight break-words">
                      {teamName}
                    </h2>
                  </div>
                  <div
                    className={`font-display text-6xl sm:text-7xl font-black tabular-nums leading-none ${
                      stale && !isFinalized ? 'text-slate-400' : 'text-white'
                    }`}
                    data-testid={`live-spectator-score-${side}`}
                  >
                    {Number.isFinite(score) ? score : 0}
                  </div>
                </div>
              );
            })}
          </div>

          {(periods.length > 1 || rules.setsToWin > 1) && (
            <div className="mt-4 flex flex-wrap justify-center gap-1.5">
              {periods.map(([a, b], idx) => (
                <span
                  key={idx}
                  className={`rounded-lg border px-2 py-1 text-xs font-bold tabular-nums ${
                    idx === currentPeriod && isLiveStatus
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                      : 'border-slate-800 bg-slate-950/60 text-slate-300'
                  }`}
                >
                  {formatPeriodLabel(idx, rules)}: {a}-{b}
                </span>
              ))}
            </div>
          )}

          {rules.setsToWin > 1 && (
            <p className="mt-3 text-center text-xs font-bold text-slate-300">
              Thắng ván/set: {snapshot.evaluation.setsWon[0]} - {snapshot.evaluation.setsWon[1]}
            </p>
          )}

          {isFinalized && (
            <div className="mt-4 rounded-xl border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-center space-y-1">
              <p className="font-display text-2xl font-black text-white tabular-nums">
                {snapshot.finalScore || formatStateScore(snapshot.state)}
              </p>
              <p className="text-xs font-bold text-sky-200 inline-flex items-center gap-1.5 justify-center">
                <Trophy className="w-4 h-4" />
                Đội thắng:{' '}
                {snapshot.finalWinnerSide === 1
                  ? snapshot.team1Name
                  : snapshot.finalWinnerSide === 2
                    ? snapshot.team2Name
                    : '—'}
              </p>
              <p className="text-[11px] text-slate-400">
                {snapshot.finalizedBy ? `Chốt bởi ${snapshot.finalizedBy}` : 'Kết quả chính thức'}
                {snapshot.finalizedAt ? ` lúc ${formatDateTime(snapshot.finalizedAt)}` : ''}
              </p>
            </div>
          )}

          {isLiveStatus && connectionLive && (
            <p className="mt-4 text-center text-[11px] text-slate-500">
              Cập nhật trực tiếp theo từng điểm · Khán giả chỉ xem, không chỉnh sửa được tỉ số
            </p>
          )}
        </section>

        <div className="flex items-center justify-between gap-2">
          <a
            href={clubUrl}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 hover:bg-slate-800 px-3 py-2 text-xs font-bold text-slate-200 transition"
          >
            <ArrowLeft className="w-4 h-4" />
            {snapshot.clubName || 'Trang CLB'}
          </a>
          {snapshot.kind === 'tournament' && snapshot.tournamentName && (
            <span className="text-xs font-semibold text-slate-500 truncate">
              {snapshot.tournamentName}
            </span>
          )}
        </div>
      </main>
    </div>
  );
};
