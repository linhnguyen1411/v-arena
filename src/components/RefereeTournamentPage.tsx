import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Clock,
  MapPin,
  Play,
  Radio,
  RefreshCw,
  ShieldCheck,
  Trophy,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { api } from '../services/api.ts';
import type { LiveSnapshot, RefereeWorkspace } from '../types/index.ts';
import type { RefereeMatchRow } from '../types/index.ts';
import { useLiveStream } from '../hooks/useLiveStream.ts';
import { clearRefereeSession, getRefereeSession, navigateApp } from '../utils/refereeSession.ts';

interface RefereeTournamentPageProps {
  tournamentId: number;
}

const STATUS_LABELS: Record<string, string> = {
  scheduled: 'Sắp diễn ra',
  ongoing: 'Đang diễn ra',
  completed: 'Đã kết thúc',
  draft: 'Bản nháp',
};

const STATUS_STYLES: Record<string, string> = {
  scheduled: 'border-sky-500/40 bg-sky-500/10 text-sky-200',
  ongoing: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200',
  completed: 'border-slate-600 bg-slate-800 text-slate-300',
  draft: 'border-slate-700 bg-slate-900 text-slate-400',
};

function formatMatchHeader(match: RefereeMatchRow): string {
  const category = (match.categoryName || '').trim();
  const group = (match.groupName || '').trim();
  const round = (match.roundName || '').trim();
  let schedulePart = '';
  if (group && round) {
    schedulePart = round.toLocaleLowerCase('vi').includes(group.toLocaleLowerCase('vi'))
      ? round
      : `${group} - ${round}`;
  } else {
    schedulePart = group || round;
  }
  return [category, schedulePart].filter(Boolean).join(' · ');
}

export const RefereeTournamentPage: React.FC<RefereeTournamentPageProps> = ({ tournamentId }) => {
  const [session, setSession] = useState<string>(() => getRefereeSession());
  const [workspace, setWorkspace] = useState<RefereeWorkspace | null>(null);
  const [loading, setLoading] = useState(Boolean(session));
  const [loadError, setLoadError] = useState<string | null>(null);
  const [expiredMessage, setExpiredMessage] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [startingMatchId, setStartingMatchId] = useState<number | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const reloadTimerRef = useRef<number | null>(null);

  const scheduleReload = useCallback(() => {
    if (reloadTimerRef.current !== null) window.clearTimeout(reloadTimerRef.current);
    reloadTimerRef.current = window.setTimeout(() => {
      reloadTimerRef.current = null;
      setReloadKey((key) => key + 1);
    }, 250);
  }, []);

  useEffect(
    () => () => {
      if (reloadTimerRef.current !== null) {
        window.clearTimeout(reloadTimerRef.current);
        reloadTimerRef.current = null;
      }
    },
    []
  );

  useEffect(() => {
    if (!session) {
      setWorkspace(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    api
      .refereeTournament(session, tournamentId)
      .then((data) => {
        if (cancelled) return;
        setWorkspace(data);
        setExpiredMessage(null);
      })
      .catch((err: any) => {
        if (cancelled) return;
        const status = err?.status;
        if (status === 401) {
          clearRefereeSession();
          setSession('');
          setLoadError('Phiên đăng nhập trọng tài đã hết hạn. Vui lòng đăng nhập lại.');
        } else {
          setLoadError(err?.message || 'Không thể tải thông tin giải đấu.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [session, tournamentId, reloadKey]);

  const streamUrl =
    session && !expiredMessage ? `/api/referee/tournaments/${tournamentId}/stream` : null;
  const streamHeaders = useMemo(
    () => ({ 'X-Referee-Session': session }),
    [session]
  );
  const stream = useLiveStream({
    url: streamUrl,
    headers: streamHeaders,
    enabled: Boolean(streamUrl),
    stopOnEvents: ['expired'],
    onEvent: (event, data) => {
      if (event === 'snapshot' && data && typeof data === 'object') {
        if (data.tournament && Array.isArray(data.matches)) {
          setWorkspace(data as RefereeWorkspace);
          setLoadError(null);
        }
        return;
      }
      if (event === 'live_update' && data && typeof data === 'object') {
        if (data.tournament && Array.isArray(data.matches)) {
          setWorkspace(data as RefereeWorkspace);
          setLoadError(null);
          return;
        }
        if (data.kind === 'tournament' && data.tournamentMatchId) {
          const matchId = Number(data.tournamentMatchId);
          const summary = data as LiveSnapshot;
          setWorkspace((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              matches: prev.matches.map((row) => {
                if (row.id !== matchId) return row;
                return { ...row, live: summary.status === 'live' ? summary : null };
              }),
            };
          });
          if (summary.status !== 'live') scheduleReload();
        }
        return;
      }
      if (event === 'tournament_changed') {
        scheduleReload();
        return;
      }
      if (event === 'expired') {
        setExpiredMessage(
          data?.message || 'Bạn đã bị gỡ khỏi danh sách trọng tài của giải đấu.'
        );
      }
    },
  });

  useEffect(() => {
    if (!stream.fatal) return;
    if (stream.fatal.status === 401) {
      clearRefereeSession();
      setSession('');
      setLoadError(stream.fatal.message);
    } else if (stream.fatal.status === 403) {
      setExpiredMessage(stream.fatal.message);
    }
  }, [stream.fatal]);

  const handleStartMatch = useCallback(
    async (match: RefereeMatchRow) => {
      if (!workspace || !session || startingMatchId !== null) return;
      if (match.live && match.live.status === 'live') {
        navigateApp(`/referee/match/${match.live.id}`);
        return;
      }
      setStartError(null);
      setStartingMatchId(match.id);
      try {
        const res = await api.createLive(
          workspace.tournament.clubId,
          { kind: 'tournament', tournamentMatchId: match.id },
          { refereeSession: session }
        );
        navigateApp(`/referee/match/${res.live.id}`);
      } catch (err: any) {
        const status = err?.status;
        if (status === 401) {
          clearRefereeSession();
          setSession('');
          setLoadError(err?.message || 'Phiên đăng nhập trọng tài đã hết hạn.');
        } else if (status === 403) {
          setExpiredMessage(err?.message || 'Bạn không còn quyền trọng tài giải này.');
        } else {
          setStartError(err?.message || 'Không bắt đầu được trận đấu, vui lòng thử lại.');
        }
      } finally {
        setStartingMatchId(null);
      }
    },
    [workspace, session, startingMatchId]
  );

  const handleRefresh = useCallback(() => {
    setStartError(null);
    setReloadKey((key) => key + 1);
  }, []);

  if (!session) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-2xl border border-slate-800 bg-slate-900 p-6 text-center space-y-4 shadow-2xl">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-400 flex items-center justify-center">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <h1 className="font-display text-xl font-extrabold uppercase text-white">
            Cần Đăng Nhập Trọng Tài
          </h1>
          <p className="text-sm text-slate-400">
            {loadError ||
              'Vui lòng đăng nhập tài khoản trọng tài (hoặc mở link mời của giải để đăng ký) trước khi vào bàn nhập điểm.'}
          </p>
          <button
            type="button"
            onClick={() =>
              navigateApp(`/referee?next=${encodeURIComponent(`/referee/tournament/${tournamentId}`)}`)
            }
            className="w-full py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm font-black cursor-pointer"
          >
            Đăng nhập trọng tài
          </button>
        </div>
      </div>
    );
  }

  if (loading && !workspace) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
        <div className="flex flex-col items-center gap-3">
          <div className="w-10 h-10 rounded-full border-4 border-emerald-500/20 border-t-emerald-500 animate-spin" />
          <p className="text-sm text-slate-400">Đang tải giải đấu…</p>
        </div>
      </div>
    );
  }

  if (loadError && !workspace) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-2xl border border-rose-500/30 bg-slate-900 p-6 text-center space-y-4">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-rose-500/15 border border-rose-500/30 text-rose-400 flex items-center justify-center">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <h1 className="font-display text-xl font-extrabold uppercase text-white">
            Không Thể Mở Giải Đấu
          </h1>
          <p className="text-sm text-rose-300" data-testid="referee-tournament-load-error">
            {loadError}
          </p>
          <div className="flex flex-col sm:flex-row gap-2">
            <button
              type="button"
              onClick={() => setReloadKey((key) => key + 1)}
              className="flex-1 py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 text-sm font-bold cursor-pointer"
            >
              Thử lại
            </button>
            <button
              type="button"
              onClick={() => navigateApp('/referee')}
              className="flex-1 py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm font-black cursor-pointer"
            >
              Về cổng trọng tài
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!workspace) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
        <p className="text-sm text-slate-400">Không có dữ liệu giải đấu.</p>
      </div>
    );
  }

  const tournament = workspace.tournament;
  const tournamentCompleted = tournament.status === 'completed';
  const connected = stream.status === 'live';
  const isLive = (match: RefereeMatchRow) => Boolean(match.live && match.live.status === 'live');
  const assignedLiveMatches = workspace.matches.filter(
    (match) => match.assignedToMe && match.status !== 'completed' && isLive(match)
  );
  const visibleMatches = workspace.matches.filter(
    (match) => match.assignedToMe && match.status !== 'completed' && !isLive(match)
  );

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 pb-10">
      <header className="sticky top-0 z-20 border-b border-slate-800 bg-slate-950/95 backdrop-blur">
        <div className="max-w-3xl mx-auto px-3 py-3 flex items-center gap-2">
          <button
            type="button"
            onClick={() => navigateApp('/referee')}
            className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 hover:text-white cursor-pointer"
            title="Về cổng trọng tài"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-emerald-400">
              Trọng tài · {workspace.referee.fullName}
            </p>
            <h1 className="text-sm sm:text-base font-extrabold text-white truncate">
              {tournament.name}
            </h1>
            <p className="text-[11px] text-slate-400 truncate">
              {tournament.clubName} · {tournament.sport}
            </p>
          </div>
          <span
            className={`shrink-0 rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-wide ${
              STATUS_STYLES[tournament.status] || STATUS_STYLES.draft
            }`}
          >
            {STATUS_LABELS[tournament.status] || tournament.status}
          </span>
          <div
            className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-[11px] font-black uppercase tracking-wide border ${
              connected
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : 'bg-amber-500/15 border-amber-500/40 text-amber-300'
            }`}
            data-testid="referee-workspace-connection"
            data-status={stream.status}
            title={connected ? 'Đang cập nhật trực tiếp' : 'Đang kết nối lại'}
          >
            {connected ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
          </div>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-3 py-4 space-y-3">
        <div className="rounded-2xl border border-slate-800 bg-slate-900 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-slate-300 inline-flex items-center gap-1.5">
            <Trophy className="w-4 h-4 text-emerald-400" />
            {tournament.liveRules?.label || tournament.sport}
          </span>
          <div className="flex items-center gap-2">
            <span className="text-slate-400">
              {visibleMatches.length} trận chờ bắt đầu
            </span>
            <button
              type="button"
              onClick={handleRefresh}
              disabled={loading || Boolean(expiredMessage)}
              data-testid="referee-workspace-refresh"
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-slate-950 border border-slate-700 text-slate-200 hover:text-white hover:border-slate-500 text-xs font-bold disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              title="Làm mới danh sách trận"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Làm mới
            </button>
          </div>
        </div>
        <p className="text-[11px] text-slate-500">
          Danh sách chỉ hiển thị các trận Admin đã phân công cho bạn và chưa bắt đầu. Luật tính điểm
          được cấu hình trong giải đấu; “Chốt tỉ số &amp; Kết thúc trận” sẽ ghi kết quả chính thức.
        </p>

        {loadError && (
          <div
            className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2.5 text-xs font-semibold text-rose-200 flex items-start gap-2"
            data-testid="referee-workspace-load-error"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{loadError}</span>
          </div>
        )}

        {expiredMessage && (
          <div
            className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-xs font-semibold text-amber-200 flex items-start gap-2"
            data-testid="referee-workspace-expired"
          >
            <Clock className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{expiredMessage}</span>
          </div>
        )}

        {tournamentCompleted && !expiredMessage && (
          <div className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-2.5 text-xs font-semibold text-slate-300">
            Giải đấu đã kết thúc — không thể bắt đầu thêm trận đấu mới.
          </div>
        )}

        {startError && (
          <div
            className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2.5 text-xs font-semibold text-rose-200 flex items-start gap-2"
            data-testid="referee-start-error"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{startError}</span>
          </div>
        )}

        {assignedLiveMatches.length > 0 && (
          <div className="space-y-2" data-testid="referee-live-resume-list">
            {assignedLiveMatches.map((match) => {
              const live = match.live;
              if (!live) return null;
              return (
                <div
                  key={match.id}
                  className="rounded-2xl border border-emerald-500/50 bg-emerald-500/5 p-3 flex flex-wrap items-center justify-between gap-2"
                  data-testid={`referee-live-resume-${match.id}`}
                >
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-300">
                      Trận đang diễn ra
                    </p>
                    <p className="text-[11px] font-semibold text-slate-400 break-words">
                      {formatMatchHeader(match)}
                    </p>
                    <p className="text-xs font-semibold text-slate-200 break-words">
                      {match.team1Name} vs {match.team2Name}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigateApp(`/referee/match/${live.id}`)}
                    className="h-9 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
                    data-testid={`referee-open-live-${match.id}`}
                  >
                    <ChevronRight className="w-4 h-4" />
                    Nhập điểm
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {visibleMatches.length === 0 && assignedLiveMatches.length === 0 ? (
          <div
            className="rounded-2xl border border-slate-800 bg-slate-900 p-6 text-center space-y-2"
            data-testid="referee-no-matches"
          >
            <p className="text-sm font-bold text-slate-200">
              {workspace.matches.length === 0
                ? 'Giải đấu chưa có trận đấu nào'
                : 'Chưa có trận nào được phân công cho bạn'}
            </p>
            <p className="text-xs text-slate-400">
              {workspace.matches.length === 0
                ? 'Vui lòng liên hệ Admin CLB để xếp lịch trận đấu trước khi nhập điểm.'
                : 'Danh sách chỉ hiện các trận Admin đã phân công và chưa bắt đầu. Bấm Làm mới nếu cần cập nhật.'}
            </p>
          </div>
        ) : visibleMatches.length > 0 ? (
          <ul className="space-y-2.5">
            {visibleMatches.map((match) => {
              const live = match.live && match.live.status === 'live' ? match.live : null;
              const completed = match.status === 'completed';
              const canStart = Boolean(match.team1Id && match.team2Id);
              const starting = startingMatchId === match.id;
              const assignedToMe = Boolean(match.assignedToMe);
              return (
                <li
                  key={match.id}
                  className={`rounded-2xl border p-3.5 space-y-3 ${
                    live
                      ? 'border-emerald-500/50 bg-emerald-500/5'
                      : completed
                        ? 'border-slate-800 bg-slate-900'
                        : 'border-slate-800 bg-slate-900'
                  }`}
                  data-testid={`referee-match-card-${match.id}`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span
                      className="font-bold uppercase tracking-wider text-slate-400"
                      data-testid={`referee-match-title-${match.id}`}
                    >
                      {formatMatchHeader(match)}
                    </span>
                    {live ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 font-black uppercase tracking-wide text-emerald-300">
                        <Radio className="w-3 h-3" />
                        Đang thi đấu
                      </span>
                    ) : completed ? (
                      <span className="rounded-full border border-slate-700 bg-slate-950/60 px-2 py-0.5 font-bold text-slate-300">
                        Đã kết thúc
                      </span>
                    ) : (
                      <span className="rounded-full border border-slate-700 bg-slate-950/60 px-2 py-0.5 font-bold text-slate-400">
                        Chưa thi đấu
                      </span>
                    )}
                  </div>

                  {(match.courtName || match.scheduledAt) && (
                    <div
                      className="flex flex-wrap items-center gap-2 text-[11px]"
                      data-testid={`referee-match-schedule-${match.id}`}
                    >
                      {match.courtName && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 font-bold text-sky-200">
                          <MapPin className="w-3 h-3" />
                          {match.courtName}
                        </span>
                      )}
                      {match.scheduledAt && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-950/60 px-2 py-0.5 font-semibold text-slate-300">
                          <Clock className="w-3 h-3" />
                          {match.scheduledAt}
                        </span>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
                    <div className="text-right">
                      <p className="text-sm font-extrabold text-white break-words">
                        {match.team1Name}
                      </p>
                    </div>
                    <div className="px-2 text-center min-w-[72px]">
                      {live ? (
                        <p className="font-display text-2xl font-black text-emerald-300 tabular-nums">
                          {live.score.team1} - {live.score.team2}
                        </p>
                      ) : completed ? (
                        <p className="font-display text-lg font-black text-white tabular-nums">
                          {match.score}
                        </p>
                      ) : (
                        <p className="text-xs font-bold text-slate-500">VS</p>
                      )}
                    </div>
                    <div className="text-left">
                      <p className="text-sm font-extrabold text-white break-words">
                        {match.team2Name}
                      </p>
                    </div>
                  </div>

                  <div
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/50 px-2.5 py-1.5 text-[11px]"
                    data-testid={`referee-match-assignment-${match.id}`}
                  >
                    <span className="text-slate-400">
                      Trọng tài:{' '}
                      <span className="font-bold text-slate-200">
                        {match.assignedRefereeName || 'Chưa phân công'}
                      </span>
                    </span>
                    {assignedToMe && !completed && (
                      <span className="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 font-black uppercase tracking-wide text-emerald-300">
                        Bạn phụ trách trận này
                      </span>
                    )}
                  </div>

                  {!completed && assignedToMe && (
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                      {!canStart ? (
                        <span className="text-xs font-semibold text-amber-300">
                          Trận chưa đủ hai đội để bắt đầu.
                        </span>
                      ) : live ? (
                        <span className="text-xs text-slate-400">
                          Trận đang diễn ra — tiếp tục nhập điểm để kết thúc trận.
                        </span>
                      ) : (
                        <span className="text-xs text-slate-400">
                          Bắt đầu trận = trận chuyển sang trực tiếp.
                        </span>
                      )}
                      {canStart && (
                        <button
                          type="button"
                          disabled={
                            starting ||
                            Boolean(expiredMessage) ||
                            tournamentCompleted ||
                            startingMatchId !== null
                          }
                          onClick={() => void handleStartMatch(match)}
                          className="h-11 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm font-black inline-flex items-center justify-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer"
                          data-testid={
                            live
                              ? `referee-open-match-${live.id}`
                              : `referee-start-match-${match.id}`
                          }
                        >
                          {live ? (
                            <>
                              <ChevronRight className="w-4 h-4" />
                              Nhập điểm
                            </>
                          ) : (
                            <>
                              <Play className="w-4 h-4" />
                              {starting ? 'Đang bắt đầu…' : 'Bắt đầu trận'}
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  )}

                  {!completed && !assignedToMe && (
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                      <span
                        className="text-xs font-semibold text-slate-400"
                        data-testid={`referee-match-readonly-${match.id}`}
                      >
                        {live
                          ? 'Trận đang diễn ra — bạn chỉ xem vì chưa được phân công trận này.'
                          : canStart
                            ? 'Chỉ xem — chờ Admin phân công trọng tài cho trận này.'
                            : 'Trận chưa đủ hai đội và chưa được phân công trọng tài.'}
                      </span>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        ) : null}
      </main>
    </div>
  );
};
