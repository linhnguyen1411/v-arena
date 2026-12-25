import React, { useEffect, useMemo, useState } from 'react';
import {
  TournamentCourt,
  TournamentMatch,
  TournamentTeam,
  LiveSnapshot,
} from '../types/index.ts';
import { formatStateScore } from '../utils/liveRules.ts';
import {
  Clock,
  ExternalLink,
  Eye,
  MapPin,
  MonitorPlay,
  Radio,
  ShieldCheck,
  X,
} from 'lucide-react';

interface TournamentLiveBoardProps {
  clubId: number;
  tournamentName: string;
  tournamentStatus: string;
  courts: TournamentCourt[];
  matches: TournamentMatch[];
  teams: TournamentTeam[];
  liveByMatchId: Record<number, LiveSnapshot>;
  isClubAdmin: boolean;
}

function matchTimeLabel(value?: string | null): string {
  const trimmed = (value || '').trim();
  if (!trimmed) return '';
  const match = /^(\d{1,2}):(\d{2})/.exec(trimmed);
  if (!match) return trimmed;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || hours > 23 || minutes > 59) return trimmed;
  const rest = trimmed.slice(match[0].length).trim();
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}${rest ? ` ${rest}` : ''}`;
}

function matchSortValue(match: TournamentMatch): number {
  const parsed = /^(\d{1,2}):(\d{2})/.exec((match.scheduledAt || '').trim());
  if (parsed) {
    const hours = Number(parsed[1]);
    const minutes = Number(parsed[2]);
    if (Number.isFinite(hours) && Number.isFinite(minutes) && hours <= 23 && minutes <= 59) {
      return hours * 60 + minutes;
    }
  }
  return 24 * 60 + match.orderIndex;
}

function sortPendingMatches(list: TournamentMatch[]): TournamentMatch[] {
  return [...list].sort(
    (a, b) => matchSortValue(a) - matchSortValue(b) || a.orderIndex - b.orderIndex || a.id - b.id
  );
}

function liveCurrentPeriodScore(live: LiveSnapshot): [number, number] {
  const periods = live.state?.periods || [];
  const current = periods[live.state?.currentPeriod ?? 0];
  return current || [live.score.team1, live.score.team2];
}

export const TournamentLiveBoard: React.FC<TournamentLiveBoardProps> = ({
  clubId,
  tournamentName,
  tournamentStatus,
  courts,
  matches,
  teams,
  liveByMatchId,
  isClubAdmin,
}) => {
  const [projecting, setProjecting] = useState(false);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    if (!projecting) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setProjecting(false);
    };
    window.addEventListener('keydown', onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [projecting]);

  useEffect(() => {
    if (!projecting) return;
    const timer = window.setInterval(() => setNow(new Date()), 15000);
    return () => window.clearInterval(timer);
  }, [projecting]);

  const teamName = (teamId: number | null, fallback: string): string => {
    if (!teamId) return fallback;
    return teams.find((team) => team.id === teamId)?.name || fallback;
  };

  const liveMatches = useMemo(
    () => Object.values(liveByMatchId).filter((live) => live.status === 'live'),
    [liveByMatchId]
  );
  const liveCount = liveMatches.length;
  const courtIds = useMemo(() => new Set(courts.map((court) => court.id)), [courts]);
  const liveMatchIds = useMemo(
    () => new Set(liveMatches.map((live) => live.tournamentMatchId).filter((id): id is number => Boolean(id))),
    [liveMatches]
  );
  const orphanLiveMatches = useMemo(
    () =>
      matches.filter(
        (match) => liveMatchIds.has(match.id) && (!match.courtId || !courtIds.has(match.courtId))
      ),
    [matches, liveMatchIds, courtIds]
  );

  const renderLiveSummary = (match: TournamentMatch, live: LiveSnapshot, projection: boolean) => {
    const currentPeriod = liveCurrentPeriodScore(live);
    const periods = live.state?.periods || [];
    const setsWon = live.score?.setsWon;
    return (
      <div className="space-y-4">
        <div
          className={`rounded-2xl border border-rose-500/40 bg-slate-950 ${
            projection ? 'p-5 sm:p-7' : 'p-3.5'
          }`}
        >
          <div
            className={`grid grid-cols-[1fr_auto_1fr] items-center ${
              projection ? 'gap-3 sm:gap-6' : 'gap-2'
            }`}
          >
            <p
              className={`text-right font-black text-white break-words leading-tight ${
                projection ? 'text-2xl sm:text-4xl' : 'text-sm'
              }`}
            >
              {teamName(match.team1Id, 'Chờ xác định')}
            </p>
            <div className="text-center px-1">
              <div
                className={`font-mono font-black tabular-nums leading-none flex items-baseline justify-center gap-1.5 ${
                  projection ? 'text-5xl sm:text-7xl' : 'text-3xl'
                }`}
              >
                <span className="text-emerald-300">{currentPeriod[0]}</span>
                <span className="text-slate-600">-</span>
                <span className="text-cyan-300">{currentPeriod[1]}</span>
              </div>
              <p className={`mt-2 text-slate-400 font-semibold ${projection ? 'text-sm' : 'text-[10px]'}`}>
                {periods.length > 1 ? `Hiệp ${(live.state?.currentPeriod ?? 0) + 1}` : 'Tỉ số hiện tại'}
                {setsWon && setsWon[0] + setsWon[1] > 0 ? ` · Set ${setsWon[0]}-${setsWon[1]}` : ''}
              </p>
            </div>
            <p
              className={`text-left font-black text-white break-words leading-tight ${
                projection ? 'text-2xl sm:text-4xl' : 'text-sm'
              }`}
            >
              {teamName(match.team2Id, 'Chờ xác định')}
            </p>
          </div>
          {periods.length > 0 && (
            <div className="flex flex-wrap items-center justify-center gap-1.5 mt-3">
              {periods.map(([a, b], idx) => (
                <span
                  key={idx}
                  className={`rounded-md border px-2 py-0.5 font-bold font-mono ${
                    projection ? 'text-sm' : 'text-[10px]'
                  } ${
                    idx === live.state.currentPeriod
                      ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                      : 'border-slate-800 bg-slate-900 text-slate-400'
                  }`}
                >
                  {a}-{b}
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span
            className={`inline-flex items-center gap-1.5 text-slate-300 ${
              projection ? 'text-base sm:text-lg' : 'text-xs'
            }`}
          >
            <ShieldCheck className={projection ? 'w-5 h-5 text-sky-400' : 'w-3.5 h-3.5 text-sky-400'} />
            <span className="text-slate-400">Trọng tài:</span>
            <span className="font-extrabold text-white">
              {match.assignedRefereeName || live.referee?.name || 'Chưa phân công'}
            </span>
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={`/live/${live.id}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-500/10 hover:bg-sky-500/20 border border-sky-500/30 text-[11px] font-bold text-sky-300"
            >
              <Eye className="w-3 h-3" />
              <span>Màn hình khán giả</span>
              <ExternalLink className="w-3 h-3" />
            </a>
            {isClubAdmin && (
              <a
                href={`/referee/admin/${clubId}/${live.id}`}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-[11px] font-bold text-emerald-300"
              >
                <Radio className="w-3 h-3" />
                <span>Nhập điểm</span>
              </a>
            )}
          </div>
        </div>
      </div>
    );
  };

  const renderUpcomingStrip = (match: TournamentMatch, projection: boolean) => (
    <div
      className={`rounded-xl border border-slate-800 bg-slate-950/60 flex flex-wrap items-center justify-between gap-2 ${
        projection ? 'px-4 py-3 text-sm' : 'px-3 py-2 text-[11px]'
      }`}
    >
      <div className="flex items-center gap-2 flex-wrap min-w-0">
        <span className="font-black uppercase tracking-wider text-amber-300">Trận kế</span>
        <span className="inline-flex items-center gap-1 font-mono font-bold text-slate-300">
          <Clock className="w-3 h-3 text-slate-500" />
          {matchTimeLabel(match.scheduledAt) || 'Chưa xếp giờ'}
        </span>
        <span className="font-bold text-emerald-400">{match.roundName}</span>
        <span className="font-semibold text-slate-100 break-words">
          {teamName(match.team1Id, 'Chờ xác định')} vs {teamName(match.team2Id, 'Chờ xác định')}
        </span>
      </div>
      <span className="text-slate-400">
        TT: <span className="font-bold text-slate-200">{match.assignedRefereeName || 'Chưa phân công'}</span>
      </span>
    </div>
  );

  const renderBoardContent = (projection: boolean) => {
    if (courts.length === 0) {
      return (
        <div className="space-y-4">
          <div className="rounded-2xl border border-dashed border-slate-700 bg-slate-900/80 p-6 text-center space-y-2">
            <MapPin className="w-7 h-7 text-slate-600 mx-auto" />
            <p className="text-sm font-bold text-slate-200">Giải đấu chưa cấu hình sân</p>
            <p className="text-xs text-slate-400">
              {isClubAdmin
                ? 'Thêm tên các sân trong phần Sửa Giải (tab Thông Tin) để bảng Live hiển thị theo từng sân.'
                : 'Các trận đang thi đấu (nếu có) vẫn được hiển thị bên dưới.'}
            </p>
          </div>
          {orphanLiveMatches.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {orphanLiveMatches.map((match) => {
                const live = liveByMatchId[match.id];
                if (!live) return null;
                return (
                  <div
                    key={match.id}
                    data-testid={`live-orphan-match-${match.id}`}
                    className="rounded-2xl border border-rose-500/40 bg-rose-500/5 p-4 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-rose-200">{match.roundName}</span>
                      <span className="px-2 py-0.5 rounded text-[10px] font-black bg-rose-500/20 text-rose-300 border border-rose-500/40 inline-flex items-center gap-1">
                        <Radio className="w-3 h-3 animate-pulse" />
                        LIVE
                      </span>
                    </div>
                    {renderLiveSummary(match, live, projection)}
                  </div>
                );
              })}
            </div>
          )}
          {orphanLiveMatches.length === 0 && matches.length > 0 && (
            <p className="text-center text-xs text-slate-500">Hiện không có trận nào đang thi đấu trực tiếp.</p>
          )}
          {matches.length === 0 && (
            <p className="text-center text-xs text-slate-500">
              Giải đấu chưa có trận đấu nào.
            </p>
          )}
        </div>
      );
    }

    return (
      <div className="space-y-5">
        <div
          className={`grid gap-4 ${
            projection ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3'
          }`}
        >
          {courts.map((court, index) => {
            const courtMatches = matches.filter((match) => match.courtId === court.id);
            const liveMatch = courtMatches.find((match) => Boolean(liveByMatchId[match.id]));
            const liveSnapshot = liveMatch ? liveByMatchId[liveMatch.id] : null;
            const isLive = Boolean(liveMatch && liveSnapshot && liveSnapshot.status === 'live');
            const pending = sortPendingMatches(courtMatches.filter((match) => match.status !== 'completed'));
            const nextMatch = pending.find((match) => match.id !== liveMatch?.id) || null;
            const completed = courtMatches.filter((match) => match.status === 'completed');
            const lastCompleted = completed.sort((a, b) => b.orderIndex - a.orderIndex || b.id - a.id)[0] || null;

            return (
              <div
                key={court.id}
                data-testid={`live-court-card-${court.id}`}
                className={`rounded-2xl border overflow-hidden flex flex-col ${
                  isLive
                    ? 'border-rose-500/50 bg-slate-900 shadow-lg shadow-rose-500/10'
                    : 'border-slate-800 bg-slate-900/90'
                } ${projection ? 'p-5 sm:p-6 space-y-4' : 'p-4 space-y-3'}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p
                      className={`font-black uppercase tracking-[0.18em] text-slate-500 ${
                        projection ? 'text-xs sm:text-sm' : 'text-[10px]'
                      }`}
                    >
                      Sân {index + 1}
                    </p>
                    <h4
                      className={`font-black text-white break-words leading-tight ${
                        projection ? 'text-2xl sm:text-4xl' : 'text-base'
                      }`}
                    >
                      {court.name}
                    </h4>
                    <div
                      className={`mt-1.5 flex flex-wrap items-center gap-1.5 ${
                        projection ? 'text-xs sm:text-sm' : 'text-[10px]'
                      }`}
                      data-testid={`live-court-match-counts-${court.id}`}
                    >
                      <span
                        data-testid={`live-court-total-${court.id}`}
                        className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 font-bold text-slate-300"
                      >
                        Tổng {courtMatches.length} trận
                      </span>
                      <span
                        data-testid={`live-court-remaining-${court.id}`}
                        className="px-1.5 py-0.5 rounded bg-amber-500/10 border border-amber-500/30 font-bold text-amber-300"
                      >
                        Còn lại {pending.length} trận
                      </span>
                    </div>
                  </div>
                  {isLive ? (
                    <span
                      className={`shrink-0 rounded-full font-black bg-rose-500/20 text-rose-300 border border-rose-500/40 inline-flex items-center gap-1.5 animate-pulse ${
                        projection ? 'px-3 py-1 text-xs sm:text-sm' : 'px-2 py-0.5 text-[10px]'
                      }`}
                    >
                      <Radio className={projection ? 'w-4 h-4' : 'w-3 h-3'} />
                      LIVE
                    </span>
                  ) : (
                    <span
                      className={`shrink-0 rounded-full font-bold bg-slate-800 text-slate-400 border border-slate-700 ${
                        projection ? 'px-3 py-1 text-xs' : 'px-2 py-0.5 text-[10px]'
                      }`}
                    >
                      Trống
                    </span>
                  )}
                </div>

                {isLive && liveMatch && liveSnapshot ? (
                  <>
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-bold text-rose-200 text-sm">{liveMatch.roundName}</span>
                      {liveMatch.stage === 'group' && liveMatch.groupId && (
                        <span className="text-slate-500">Vòng bảng</span>
                      )}
                    </div>
                    {renderLiveSummary(liveMatch, liveSnapshot, projection)}
                  </>
                ) : (
                  <div
                    className={`rounded-2xl border border-dashed border-slate-800 bg-slate-950/40 text-center ${
                      projection ? 'px-4 py-8' : 'px-3 py-5'
                    }`}
                  >
                    <p className={`font-bold text-slate-400 ${projection ? 'text-lg' : 'text-xs'}`}>
                      Sân đang trống
                    </p>
                    <p className={`text-slate-500 mt-1 ${projection ? 'text-sm' : 'text-[11px]'}`}>
                      {nextMatch
                        ? 'Chuẩn bị cho trận kế tiếp bên dưới.'
                        : 'Chưa có trận nào được xếp vào sân này.'}
                    </p>
                  </div>
                )}

                {nextMatch && renderUpcomingStrip(nextMatch, projection)}

                {!nextMatch && !isLive && lastCompleted && (
                  <div className="rounded-xl border border-slate-800 bg-slate-950/50 px-3 py-2 text-[11px] text-slate-400 flex items-center justify-between gap-2">
                    <span className="truncate">
                      Kết thúc:{' '}
                      <span className="text-slate-200 font-semibold">
                        {teamName(lastCompleted.team1Id, 'Chờ xác định')}
                      </span>{' '}
                      vs{' '}
                      <span className="text-slate-200 font-semibold">
                        {teamName(lastCompleted.team2Id, 'Chờ xác định')}
                      </span>
                    </span>
                    <span className="font-mono font-bold text-slate-200 shrink-0">
                      {lastCompleted.score || '—'}
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {orphanLiveMatches.length > 0 && (
          <div className="space-y-3">
            <h4 className="text-sm font-extrabold text-rose-200 flex items-center gap-2">
              <Radio className="w-4 h-4 animate-pulse" />
              Đang thi đấu (chưa gắn sân)
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {orphanLiveMatches.map((match) => {
                const live = liveByMatchId[match.id];
                if (!live) return null;
                return (
                  <div
                    key={match.id}
                    data-testid={`live-orphan-match-${match.id}`}
                    className="rounded-2xl border border-rose-500/40 bg-rose-500/5 p-4 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-rose-200">{match.roundName}</span>
                      <span className="px-2 py-0.5 rounded text-[10px] font-black bg-rose-500/20 text-rose-300 border border-rose-500/40 inline-flex items-center gap-1">
                        <Radio className="w-3 h-3 animate-pulse" />
                        LIVE
                      </span>
                    </div>
                    {renderLiveSummary(match, live, projection)}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {liveCount === 0 && (
          <p className="text-center text-xs text-slate-500">
            Hiện chưa có trận nào đang thi đấu trực tiếp. Bảng sẽ tự cập nhật khi trọng tài bắt đầu trận.
          </p>
        )}
      </div>
    );
  };

  if (projecting) {
    return (
      <div
        className="fixed inset-0 z-[100] bg-slate-950 overflow-y-auto"
        role="dialog"
        aria-modal="true"
        aria-label="Trình chiếu bảng Live sân đấu"
        data-testid="live-board-fullscreen"
      >
        <div className="min-h-full p-4 sm:p-8 space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-black uppercase tracking-[0.25em] text-emerald-400">
                V-Arena · Bảng Live Sân Đấu
              </p>
              <h2 className="text-2xl sm:text-4xl font-black text-white mt-1">{tournamentName}</h2>
              <p className="text-xs sm:text-base text-slate-400 mt-1">
                {tournamentStatus === 'completed' ? 'Giải đã kết thúc' : 'Đang diễn ra'} · {courts.length} sân ·{' '}
                {liveCount} trận trực tiếp ·{' '}
                {now.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setProjecting(false)}
              data-testid="live-board-exit-project"
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs sm:text-sm font-bold transition cursor-pointer"
            >
              <X className="w-4 h-4" />
              Thoát trình chiếu (Esc)
            </button>
          </div>
          {renderBoardContent(true)}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5" data-testid="tournament-live-board">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h3 className="text-xl font-extrabold text-white flex items-center gap-2">
            <Radio className={`w-5 h-5 ${liveCount > 0 ? 'text-rose-400 animate-pulse' : 'text-slate-500'}`} />
            Bảng Live Sân Đấu
          </h3>
          <p className="text-xs text-slate-400 mt-1">
            Theo dõi cặp đang thi đấu, tỉ số và trọng tài theo từng sân — tự cập nhật trực tiếp, sẵn sàng để trình chiếu.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {liveCount > 0 && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-rose-500/40 bg-rose-500/10 text-[11px] font-black text-rose-300">
              <span className="w-2 h-2 rounded-full bg-rose-400 animate-pulse" />
              {liveCount} trận trực tiếp
            </span>
          )}
          <button
            type="button"
            onClick={() => setProjecting(true)}
            data-testid="live-board-project"
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black shadow-md shadow-emerald-600/20 transition cursor-pointer"
          >
            <MonitorPlay className="w-4 h-4" />
            Trình chiếu toàn màn hình
          </button>
        </div>
      </div>
      {renderBoardContent(false)}
    </div>
  );
};
