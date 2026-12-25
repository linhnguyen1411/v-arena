import React, { useMemo, useState } from 'react';
import {
  TournamentCourt,
  TournamentMatch,
  TournamentTeam,
  TournamentRefereeRow,
  LiveSnapshot,
} from '../types/index.ts';
import { formatStateScore } from '../utils/liveRules.ts';
import {
  AlertCircle,
  Calendar,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Edit3,
  ExternalLink,
  Eye,
  Loader2,
  MapPin,
  Plus,
  Radio,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';

export interface CourtAssignmentInput {
  courtId: number;
  scheduledAt: string;
  refereeId: number | null;
}

const COURT_PENDING_PREVIEW_LIMIT = 2;

interface TournamentCourtBoardProps {
  clubId: number;
  tournamentName: string;
  courts: TournamentCourt[];
  matches: TournamentMatch[];
  teams: TournamentTeam[];
  referees: TournamentRefereeRow[];
  refereeListError: string | null;
  isClubAdmin: boolean;
  isTournamentStarted: boolean;
  isTournamentCompleted: boolean;
  liveByMatchId: Record<number, LiveSnapshot>;
  startingLiveMatchId: number | null;
  liveActionError: { matchId: number; message: string } | null;
  savingMatchId: number | null;
  assigningRefereeMatchId: number | null;
  refereeAssignError: { matchId: number; message: string } | null;
  onSaveAssignment: (match: TournamentMatch, input: CourtAssignmentInput) => Promise<string | null>;
  onUnassignCourt: (match: TournamentMatch) => Promise<string | null>;
  onAssignReferee: (match: TournamentMatch, refereeId: number | null) => void | Promise<void>;
  onStartLive: (match: TournamentMatch) => void | Promise<void>;
  onEditMatch: (match: TournamentMatch) => void;
  onClearLiveError: (matchId: number) => void;
  onConfigureCourts: () => void;
  onGoToSchedule?: () => void;
  categoryNameFor?: (categoryId?: number | null) => string;
}

interface AssignTargetState {
  matchId: number;
  courtId: number;
  scheduledAt: string;
  refereeId: string;
}

function toTimeInput(value?: string | null): string {
  const match = /^(\d{1,2}):(\d{2})(?=$|\s|[^\d])/.exec((value || '').trim());
  if (!match) return '';
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || hours > 23 || minutes > 59) return '';
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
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
  return [...list].sort((a, b) => matchSortValue(a) - matchSortValue(b) || a.orderIndex - b.orderIndex || a.id - b.id);
}

function liveCurrentPeriodScore(live: LiveSnapshot): [number, number] {
  const periods = live.state?.periods || [];
  const current = periods[live.state?.currentPeriod ?? 0];
  return current || [live.score.team1, live.score.team2];
}

export const TournamentCourtBoard: React.FC<TournamentCourtBoardProps> = ({
  clubId,
  tournamentName,
  courts,
  matches,
  teams,
  referees,
  refereeListError,
  isClubAdmin,
  isTournamentStarted,
  isTournamentCompleted,
  liveByMatchId,
  startingLiveMatchId,
  liveActionError,
  savingMatchId,
  assigningRefereeMatchId,
  refereeAssignError,
  onSaveAssignment,
  onUnassignCourt,
  onAssignReferee,
  onStartLive,
  onEditMatch,
  onClearLiveError,
  onConfigureCourts,
  onGoToSchedule,
  categoryNameFor,
}) => {
  const [assignTarget, setAssignTarget] = useState<AssignTargetState | null>(null);
  const [assignError, setAssignError] = useState<string | null>(null);
  const [assigning, setAssigning] = useState(false);
  const [rowError, setRowError] = useState<{ matchId: number; message: string } | null>(null);
  const [expandedPendingCourts, setExpandedPendingCourts] = useState<Record<number, boolean>>({});

  const teamName = (teamId: number | null, fallback: string): string => {
    if (!teamId) return fallback;
    return teams.find((team) => team.id === teamId)?.name || fallback;
  };

  const renderCategoryBadge = (categoryId?: number | null) => {
    const name = categoryNameFor?.(categoryId);
    if (!name) return null;
    return (
      <span className="shrink-0 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[10px] font-bold">
        {name}
      </span>
    );
  };

  const pendingMatches = useMemo(
    () => sortPendingMatches(matches.filter((match) => match.status !== 'completed')),
    [matches]
  );
  const courtIds = useMemo(() => new Set(courts.map((court) => court.id)), [courts]);
  const unassignedMatches = useMemo(
    () => pendingMatches.filter((match) => !match.courtId || !courtIds.has(match.courtId)),
    [pendingMatches, courtIds]
  );
  const liveCourtIds = useMemo(() => {
    const ids: number[] = [];
    courts.forEach((court) => {
      if (matches.some((match) => match.courtId === court.id && liveByMatchId[match.id])) {
        ids.push(court.id);
      }
    });
    return ids;
  }, [courts, matches, liveByMatchId]);
  const liveCount = Object.keys(liveByMatchId).length;

  const openAssignModal = (prefill?: { matchId?: number; courtId?: number }) => {
    if (!isClubAdmin || isTournamentCompleted) return;
    if (courts.length === 0) return;
    if (pendingMatches.length === 0) return;
    const preferred =
      (prefill?.matchId ? pendingMatches.find((match) => match.id === prefill.matchId) : undefined) ||
      (prefill?.courtId !== undefined
        ? pendingMatches.find((match) => match.courtId === prefill.courtId)
        : undefined) ||
      pendingMatches.find((match) => !match.courtId) ||
      pendingMatches[0];
    if (!preferred) return;
    const courtId =
      prefill?.courtId && courtIds.has(prefill.courtId)
        ? prefill.courtId
        : preferred.courtId && courtIds.has(preferred.courtId)
          ? preferred.courtId
          : courts[0].id;
    setAssignError(null);
    setAssignTarget({
      matchId: preferred.id,
      courtId,
      scheduledAt: toTimeInput(preferred.scheduledAt),
      refereeId: preferred.assignedRefereeId ? String(preferred.assignedRefereeId) : '',
    });
  };

  const handleModalMatchChange = (rawId: string) => {
    const nextMatch = pendingMatches.find((match) => match.id === Number(rawId));
    if (!nextMatch) return;
    setAssignTarget((prev) =>
      prev
        ? {
            matchId: nextMatch.id,
            courtId: prev.courtId && courtIds.has(prev.courtId) ? prev.courtId : nextMatch.courtId || courts[0]?.id || 0,
            scheduledAt: toTimeInput(nextMatch.scheduledAt),
            refereeId: nextMatch.assignedRefereeId ? String(nextMatch.assignedRefereeId) : '',
          }
        : prev
    );
    setAssignError(null);
  };

  const handleSubmitAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignTarget || assigning) return;
    const match = matches.find((row) => row.id === assignTarget.matchId);
    if (!match) {
      setAssignError('Không tìm thấy trận đấu đã chọn. Vui lòng chọn lại trận.');
      return;
    }
    if (!isClubAdmin) {
      setAssignError('Chỉ Admin CLB mới được xếp trận vào sân. Vui lòng đăng nhập Admin!');
      return;
    }
    if (isTournamentCompleted) {
      setAssignError('Giải đấu đã kết thúc, không thể xếp lịch sân mới.');
      return;
    }
    if (!assignTarget.courtId || !courtIds.has(assignTarget.courtId)) {
      setAssignError('Vui lòng chọn sân thi đấu hợp lệ.');
      return;
    }
    setAssigning(true);
    setAssignError(null);
    try {
      const error = await onSaveAssignment(match, {
        courtId: assignTarget.courtId,
        scheduledAt: assignTarget.scheduledAt,
        refereeId: assignTarget.refereeId ? Number(assignTarget.refereeId) : null,
      });
      if (error) {
        setAssignError(error);
        return;
      }
      setAssignTarget(null);
    } catch (err) {
      console.error('[courts] Lỗi không mong đợi khi xếp trận vào sân:', err);
      setAssignError('Không thể xếp trận vào sân, vui lòng thử lại.');
    } finally {
      setAssigning(false);
    }
  };

  const handleRemoveFromCourt = async (match: TournamentMatch) => {
    if (!isClubAdmin) {
      setRowError({ matchId: match.id, message: 'Chỉ Admin CLB mới được điều chỉnh sân thi đấu. Vui lòng đăng nhập Admin!' });
      return;
    }
    if (isTournamentCompleted) {
      setRowError({ matchId: match.id, message: 'Giải đấu đã kết thúc, không thể thay đổi lịch sân.' });
      return;
    }
    setRowError(null);
    try {
      const error = await onUnassignCourt(match);
      if (error) {
        setRowError({ matchId: match.id, message: error });
      }
    } catch (err) {
      console.error('[courts] Lỗi không mong đợi khi gỡ trận khỏi sân:', err);
      setRowError({ matchId: match.id, message: 'Không thể gỡ trận khỏi sân, vui lòng thử lại.' });
    }
  };

  const renderRefereeControl = (match: TournamentMatch) => {
    if (!isClubAdmin || isTournamentCompleted) {
      return (
        <p className="text-[11px] text-slate-400 flex items-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5 text-sky-400 shrink-0" />
          <span>
            Trọng tài:{' '}
            <span className="font-bold text-slate-200">{match.assignedRefereeName || 'Chưa phân công'}</span>
          </span>
        </p>
      );
    }
    return (
      <div className="space-y-1">
        <div className="flex items-center gap-1.5 flex-wrap">
          <ShieldCheck className="w-3.5 h-3.5 text-sky-400 shrink-0" />
          <select
            value={match.assignedRefereeId ? String(match.assignedRefereeId) : ''}
            disabled={savingMatchId !== null || assigningRefereeMatchId !== null}
            onChange={(e) => {
              const raw = e.target.value;
              setRowError(null);
              void onAssignReferee(match, raw ? Number(raw) : null);
            }}
            data-testid={`court-assign-referee-${match.id}`}
            className="h-7 min-w-[140px] max-w-[220px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2 text-[11px] font-semibold text-white focus:outline-none focus:border-sky-500 disabled:opacity-50 cursor-pointer"
          >
            <option value="">Chưa phân công</option>
            {match.assignedRefereeId &&
              match.assignedRefereeName &&
              !referees.some((referee) => referee.refereeId === match.assignedRefereeId) && (
                <option value={match.assignedRefereeId}>{match.assignedRefereeName}</option>
              )}
            {referees.map((referee) => (
              <option key={referee.refereeId} value={referee.refereeId}>
                {referee.fullName}
              </option>
            ))}
          </select>
          {assigningRefereeMatchId === match.id && (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-400" />
          )}
        </div>
        {refereeAssignError?.matchId === match.id && (
          <p
            className="text-[11px] font-semibold text-rose-400 flex items-start gap-1.5"
            data-testid={`court-referee-assign-error-${match.id}`}
          >
            <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>{refereeAssignError.message}</span>
          </p>
        )}
      </div>
    );
  };

  const renderStartLiveButton = (match: TournamentMatch) => {
    const live = liveByMatchId[match.id];
    if (!isClubAdmin || isTournamentCompleted) return null;
    if (live && live.status === 'live') return null;
    const canStart = Boolean(isTournamentStarted && match.team1Id && match.team2Id);
    const title = !isTournamentStarted
      ? "Giải đấu chưa bắt đầu. Vui lòng bấm 'Bắt Đầu Giải' trước khi bắt đầu trận."
      : !match.team1Id || !match.team2Id
        ? 'Trận đấu chưa đủ hai đội để bắt đầu.'
        : undefined;
    return (
      <button
        type="button"
        disabled={
          savingMatchId !== null ||
          startingLiveMatchId !== null ||
          !canStart
        }
        title={title}
        onClick={() => {
          onClearLiveError(match.id);
          void onStartLive(match);
        }}
        data-testid={`court-start-live-${match.id}`}
        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 text-[11px] font-bold text-rose-300 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
      >
        {startingLiveMatchId === match.id ? (
          <Loader2 className="w-3 h-3 animate-spin" />
        ) : (
          <Radio className="w-3 h-3" />
        )}
        <span>{startingLiveMatchId === match.id ? 'Đang bắt đầu...' : 'Bắt đầu trận'}</span>
      </button>
    );
  };

  const renderLivePanel = (match: TournamentMatch, live: LiveSnapshot, court: TournamentCourt) => {
    const currentPeriod = liveCurrentPeriodScore(live);
    const periodCount = live.state?.periods?.length || 0;
    const setsWon = live.score?.setsWon;
    return (
      <div
        className="rounded-xl border border-rose-500/40 bg-rose-500/5 p-3 space-y-2.5"
        data-testid={`court-live-${court.id}`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 min-w-0">
            <span className="text-[11px] font-bold text-rose-200 truncate">{match.roundName}</span>
            {renderCategoryBadge(match.categoryId)}
          </span>
          <span className="shrink-0 px-2 py-0.5 rounded text-[10px] font-black bg-rose-500/20 text-rose-300 border border-rose-500/40 inline-flex items-center gap-1 animate-pulse">
            <Radio className="w-3 h-3" />
            ĐANG THI ĐẤU
          </span>
        </div>
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
          <p className="text-right text-sm font-extrabold text-white break-words">
            {teamName(match.team1Id, 'Chờ xác định')}
          </p>
          <div
            className="px-2 text-center rounded-lg bg-slate-950 border border-rose-500/40 py-1"
            data-testid={`court-live-score-${court.id}`}
          >
            <span className="font-mono font-black text-2xl text-emerald-300">{currentPeriod[0]}</span>
            <span className="font-mono font-black text-xl text-slate-500 mx-1">-</span>
            <span className="font-mono font-black text-2xl text-cyan-300">{currentPeriod[1]}</span>
          </div>
          <p className="text-left text-sm font-extrabold text-white break-words">
            {teamName(match.team2Id, 'Chờ xác định')}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            Trọng tài:{' '}
            <span className="font-bold text-slate-200">
              {match.assignedRefereeName || live.referee?.name || 'Chưa phân công'}
            </span>
          </span>
          <span className="font-mono text-slate-400">
            {periodCount > 1 ? `Hiệp ${(live.state?.currentPeriod ?? 0) + 1}: ` : ''}
            {formatStateScore(live.state)}
            {setsWon && setsWon[0] + setsWon[1] > 0
              ? ` · Set ${setsWon[0]}-${setsWon[1]}`
              : ''}
          </span>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 pt-1 border-t border-rose-500/20">
          <a
            href={`/live/${live.id}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-500/10 hover:bg-sky-500/20 border border-sky-500/30 text-[11px] font-bold text-sky-300"
          >
            <Eye className="w-3 h-3" />
            <span>Màn hình khán giả</span>
            <ExternalLink className="w-3 h-3" />
          </a>
          {isClubAdmin && (
            <a
              href={`/referee/admin/${clubId}/${live.id}`}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-[11px] font-bold text-emerald-300"
            >
              <Radio className="w-3 h-3" />
              <span>Nhập điểm &amp; Chốt tỉ số</span>
            </a>
          )}
        </div>
      </div>
    );
  };

  const canAssignNow = isClubAdmin && !isTournamentCompleted && courts.length > 0 && pendingMatches.length > 0;

  return (
    <div className="space-y-5" data-testid="tournament-court-board">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h3 className="text-xl font-extrabold text-white flex items-center gap-2">
            <MapPin className="w-5 h-5 text-emerald-400" />
            Sơ Đồ Sân Đấu
          </h3>
          <p className="text-xs text-slate-400 mt-1">
            {tournamentName} · {courts.length} sân · {liveCount} trận đang thi đấu · {pendingMatches.length} trận chờ đấu
          </p>
        </div>
        {isClubAdmin && (
          <button
            type="button"
            onClick={onConfigureCourts}
            data-testid="court-board-configure"
            className="self-start sm:self-auto inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-emerald-400 transition cursor-pointer"
          >
            <Edit3 className="w-3.5 h-3.5" />
            Cấu hình sân
          </button>
        )}
      </div>

      {isClubAdmin && isTournamentCompleted && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs font-semibold text-amber-300">
          Giải đấu đã kết thúc — bảng sân chỉ còn xem lại, không thể xếp trận mới.
        </div>
      )}
      {isClubAdmin && !isTournamentStarted && !isTournamentCompleted && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs font-semibold text-amber-300">
          Giải đấu chưa bắt đầu. Admin vẫn có thể xếp trận vào sân, phân công trọng tài và đặt giờ dự kiến; nút bắt đầu trận sẽ khả dụng sau khi bấm &quot;Bắt Đầu Giải&quot;.
        </div>
      )}
      {isClubAdmin && refereeListError && (
        <div
          className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs font-semibold text-rose-300 flex items-start gap-2"
          data-testid="court-referee-list-error"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span className="break-words">{refereeListError}</span>
        </div>
      )}
      {isClubAdmin && !isTournamentCompleted && matches.length === 0 && (
        <div
          className="rounded-xl border border-sky-500/40 bg-sky-500/10 px-4 py-3 text-xs font-semibold text-sky-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
          data-testid="court-board-no-matches"
        >
          <span>
            Giải đấu chưa có trận đấu nào. Tạo lịch thi đấu trước, sau đó quay lại đây để xếp trận vào sân, phân
            công trọng tài và đặt giờ dự kiến.
          </span>
          {onGoToSchedule && (
            <button
              type="button"
              onClick={onGoToSchedule}
              className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-bold text-emerald-300 transition cursor-pointer"
            >
              Sang Lịch Thi Đấu
            </button>
          )}
        </div>
      )}

      {courts.length === 0 ? (
        <div
          className="bg-slate-900/90 rounded-2xl border border-dashed border-slate-700 p-8 text-center space-y-3"
          data-testid="court-board-empty"
        >
          <MapPin className="w-8 h-8 text-slate-600 mx-auto" />
          <p className="text-sm font-bold text-slate-200">Chưa cấu hình sân cho giải đấu này</p>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            {isClubAdmin
              ? 'Thêm tên các sân trong phần Sửa Giải (tab Thông Tin) để bắt đầu xếp trận vào sân, phân công trọng tài và theo dõi trực tiếp theo sân.'
              : 'Admin CLB chưa thêm sân thi đấu cho giải này. Lịch thi đấu vẫn xem được ở tab Lịch Thi Đấu.'}
          </p>
          {isClubAdmin && (
            <button
              type="button"
              onClick={onConfigureCourts}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition cursor-pointer"
            >
              <Edit3 className="w-3.5 h-3.5" />
              Thêm sân trong Sửa Giải
            </button>
          )}
        </div>
      ) : (
        <>
          {isClubAdmin && referees.length === 0 && !refereeListError && (
            <p className="text-[11px] text-slate-500">
              Chưa có trọng tài tham gia giải — tạo link mời trọng tài ở tab Thông Tin để phân công cho từng trận.
            </p>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {courts.map((court, index) => {
              const courtMatches = matches.filter((match) => match.courtId === court.id);
              const liveMatch = courtMatches.find((match) => Boolean(liveByMatchId[match.id]));
              const liveSnapshot = liveMatch ? liveByMatchId[liveMatch.id] : null;
              const pending = sortPendingMatches(courtMatches.filter((match) => match.status !== 'completed'));
              const nextMatch = pending.find((match) => match.id !== liveMatch?.id) || null;
              const otherPending = pending.filter(
                (match) => match.id !== liveMatch?.id && match.id !== nextMatch?.id
              );
              const pendingOverflow = otherPending.length > COURT_PENDING_PREVIEW_LIMIT;
              const pendingExpanded = Boolean(expandedPendingCourts[court.id]);
              const visibleOtherPending =
                pendingOverflow && !pendingExpanded
                  ? otherPending.slice(0, COURT_PENDING_PREVIEW_LIMIT)
                  : otherPending;
              const hiddenPendingCount = otherPending.length - visibleOtherPending.length;
              const completed = courtMatches
                .filter((match) => match.status === 'completed')
                .sort((a, b) => b.orderIndex - a.orderIndex || b.id - a.id);
              const lastCompleted = completed[0] || null;
              const isLive = Boolean(liveMatch && liveSnapshot && liveSnapshot.status === 'live');

              return (
                <div
                  key={court.id}
                  data-testid={`court-card-${court.id}`}
                  className={`rounded-2xl border overflow-hidden flex flex-col transition ${
                    isLive
                      ? 'border-rose-500/50 bg-slate-900 shadow-lg shadow-rose-500/10'
                      : 'border-slate-800 bg-slate-900/90'
                  }`}
                >
                  <div className="px-4 py-3 border-b border-slate-800 bg-slate-950/50 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[10px] font-black uppercase tracking-wider text-slate-500">
                        Sân {index + 1}
                      </p>
                      <h4 className="text-base font-extrabold text-white truncate" title={court.name}>
                        {court.name}
                      </h4>
                      <div
                        className="mt-1.5 flex flex-wrap items-center gap-1.5"
                        data-testid={`court-match-counts-${court.id}`}
                      >
                        <span
                          data-testid={`court-total-${court.id}`}
                          className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-[10px] font-bold text-slate-300"
                        >
                          Tổng {courtMatches.length} trận
                        </span>
                        <span
                          data-testid={`court-remaining-${court.id}`}
                          className="px-1.5 py-0.5 rounded bg-amber-500/10 border border-amber-500/30 text-[10px] font-bold text-amber-300"
                        >
                          Còn lại {pending.length} trận
                        </span>
                      </div>
                    </div>
                    {isLive ? (
                      <span className="shrink-0 px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-500/20 text-rose-300 border border-rose-500/40 inline-flex items-center gap-1">
                        <Radio className="w-3 h-3 animate-pulse" />
                        Live
                      </span>
                    ) : (
                      <span className="shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-800 text-slate-400 border border-slate-700">
                        Trống
                      </span>
                    )}
                  </div>

                  <div className="p-4 space-y-3 flex-1">
                    {isLive && liveMatch && liveSnapshot ? (
                      renderLivePanel(liveMatch, liveSnapshot, court)
                    ) : (
                      <div className="rounded-xl border border-dashed border-slate-800 bg-slate-950/40 px-3 py-4 text-center">
                        <p className="text-xs font-bold text-slate-400">Sân đang trống</p>
                        <p className="text-[11px] text-slate-500 mt-0.5">Chưa có trận nào đang thi đấu.</p>
                      </div>
                    )}

                    {liveActionError?.matchId &&
                      (liveActionError.matchId === liveMatch?.id || liveActionError.matchId === nextMatch?.id) && (
                        <p
                          className="text-[11px] font-semibold text-rose-400 flex items-start gap-1.5"
                          data-testid="court-live-action-error"
                        >
                          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span>{liveActionError.message}</span>
                        </p>
                      )}

                    {nextMatch && (
                      <div
                        className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 space-y-2"
                        data-testid={`court-next-${court.id}`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-black uppercase tracking-wider text-amber-300">
                            Trận kế
                          </span>
                          <span className="inline-flex items-center gap-1 text-[11px] font-mono font-bold text-slate-300">
                            <Clock className="w-3 h-3 text-slate-500" />
                            {matchTimeLabel(nextMatch.scheduledAt) || 'Chưa xếp giờ'}
                          </span>
                        </div>
                        <div>
                          <p className="text-[11px] font-bold text-emerald-400 flex items-center gap-1.5 flex-wrap">
                            <span>{nextMatch.roundName}</span>
                            {renderCategoryBadge(nextMatch.categoryId)}
                          </p>
                          <p className="text-sm font-extrabold text-white break-words mt-0.5">
                            {teamName(nextMatch.team1Id, 'Chờ xác định')}{' '}
                            <span className="text-slate-500 font-bold">vs</span>{' '}
                            {teamName(nextMatch.team2Id, 'Chờ xác định')}
                          </p>
                        </div>
                        {renderRefereeControl(nextMatch)}
                        {rowError?.matchId === nextMatch.id && (
                          <p className="text-[11px] font-semibold text-rose-400 flex items-start gap-1.5">
                            <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                            <span>{rowError.message}</span>
                          </p>
                        )}
                        {isClubAdmin && !isTournamentCompleted && (
                          <div className="flex flex-wrap items-center justify-end gap-1.5 pt-2 border-t border-slate-800/80">
                            {renderStartLiveButton(nextMatch)}
                            <button
                              type="button"
                              disabled={savingMatchId !== null || assigningRefereeMatchId !== null}
                              onClick={() => openAssignModal({ matchId: nextMatch.id, courtId: court.id })}
                              data-testid={`court-assign-open-${nextMatch.id}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-bold text-slate-200 disabled:opacity-50 cursor-pointer"
                            >
                              <Calendar className="w-3 h-3" />
                              <span>Đổi lịch</span>
                            </button>
                            <button
                              type="button"
                              disabled={savingMatchId !== null}
                              onClick={() => {
                                setRowError(null);
                                onEditMatch(nextMatch);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-bold text-slate-200 disabled:opacity-50 cursor-pointer"
                            >
                              <Edit3 className="w-3 h-3" />
                              <span>Sửa trận</span>
                            </button>
                            <button
                              type="button"
                              disabled={savingMatchId !== null}
                              onClick={() => void handleRemoveFromCourt(nextMatch)}
                              data-testid={`court-unassign-${nextMatch.id}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-[11px] font-bold text-rose-300 disabled:opacity-50 cursor-pointer"
                            >
                              {savingMatchId === nextMatch.id ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Trash2 className="w-3 h-3" />
                              )}
                              <span>Gỡ khỏi sân</span>
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {otherPending.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                          Trận chờ khác trên sân ({otherPending.length})
                        </p>
                        <ul className="space-y-1.5">
                          {visibleOtherPending.map((match) => (
                            <li
                              key={match.id}
                              data-testid={`court-pending-row-${match.id}`}
                              className="rounded-lg border border-slate-800 bg-slate-900/60 px-2.5 py-2 space-y-1.5"
                            >
                              <div className="flex items-center justify-between gap-2 text-[11px]">
                                <span className="flex items-center gap-1.5 min-w-0">
                                  <span className="font-bold text-slate-300 truncate">{match.roundName}</span>
                                  {renderCategoryBadge(match.categoryId)}
                                </span>
                                <span className="font-mono text-slate-400 shrink-0">
                                  {matchTimeLabel(match.scheduledAt) || 'Chưa xếp giờ'}
                                </span>
                              </div>
                              <p className="text-xs font-semibold text-slate-100 break-words">
                                {teamName(match.team1Id, 'Chờ xác định')}{' '}
                                <span className="text-slate-500">vs</span>{' '}
                                {teamName(match.team2Id, 'Chờ xác định')}
                              </p>
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-[10px] text-slate-500">
                                  TT: {match.assignedRefereeName || 'Chưa phân công'}
                                </span>
                                {isClubAdmin && !isTournamentCompleted && (
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      disabled={savingMatchId !== null}
                                      onClick={() => openAssignModal({ matchId: match.id, courtId: court.id })}
                                      className="px-2 py-0.5 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[10px] font-bold text-slate-200 disabled:opacity-50 cursor-pointer"
                                    >
                                      Xếp lại
                                    </button>
                                    <button
                                      type="button"
                                      disabled={savingMatchId !== null}
                                      onClick={() => void handleRemoveFromCourt(match)}
                                      className="px-2 py-0.5 rounded-md bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-[10px] font-bold text-rose-300 disabled:opacity-50 cursor-pointer"
                                    >
                                      Gỡ
                                    </button>
                                  </div>
                                )}
                              </div>
                              {rowError?.matchId === match.id && (
                                <p className="text-[11px] font-semibold text-rose-400 flex items-start gap-1.5">
                                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                  <span>{rowError.message}</span>
                                </p>
                              )}
                              {refereeAssignError?.matchId === match.id && (
                                <p className="text-[11px] font-semibold text-rose-400 flex items-start gap-1.5">
                                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                  <span>{refereeAssignError.message}</span>
                                </p>
                              )}
                            </li>
                          ))}
                        </ul>
                        {pendingOverflow && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedPendingCourts((prev) => ({
                                ...prev,
                                [court.id]: !prev[court.id],
                              }))
                            }
                            aria-expanded={pendingExpanded}
                            data-testid={`court-pending-toggle-${court.id}`}
                            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800/80 hover:bg-slate-700 border border-slate-700 text-[11px] font-bold text-slate-200 transition cursor-pointer"
                          >
                            {pendingExpanded ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {pendingExpanded ? 'Thu gọn' : `Xem thêm ${hiddenPendingCount} trận`}
                            </span>
                          </button>
                        )}
                      </div>
                    )}

                    {!isLive && !nextMatch && otherPending.length === 0 && (
                      <p className="text-[11px] text-slate-500 text-center">
                        Chưa có trận nào được xếp vào sân này.
                      </p>
                    )}

                    {lastCompleted && (
                      <div className="rounded-lg border border-slate-800/80 bg-slate-950/40 px-2.5 py-1.5 text-[11px] text-slate-400 flex items-center justify-between gap-2">
                        <span className="truncate">
                          Vừa xong:{' '}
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

                  {isClubAdmin && !isTournamentCompleted && (
                    <div className="px-4 py-3 border-t border-slate-800 bg-slate-950/30">
                      <button
                        type="button"
                        disabled={!canAssignNow}
                        title={
                          matches.length === 0
                            ? 'Giải đấu chưa có trận đấu nào. Vào tab Lịch Thi Đấu để tạo trận trước.'
                            : pendingMatches.length === 0
                              ? 'Không còn trận nào chưa đấu để xếp vào sân.'
                              : undefined
                        }
                        onClick={() => openAssignModal({ courtId: court.id })}
                        data-testid={`court-open-assign-${court.id}`}
                        className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600/90 hover:bg-emerald-500 text-white text-xs font-black transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Xếp trận vào sân
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div
            className="bg-slate-900/90 rounded-2xl border border-slate-800 p-5 space-y-3"
            data-testid="court-unassigned-panel"
          >
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-extrabold text-white flex items-center gap-2">
                <Calendar className="w-4 h-4 text-amber-400" />
                Trận chưa xếp sân
              </h4>
              <span className="text-xs text-slate-400 font-mono tabular-nums">
                {unassignedMatches.length} trận
              </span>
            </div>
            {unassignedMatches.length === 0 ? (
              <p className="text-xs text-slate-500">
                Tất cả trận chưa đấu đã được xếp vào sân.
              </p>
            ) : (
              <ul className="space-y-2">
                {unassignedMatches.map((match) => {
                  const live = liveByMatchId[match.id];
                  return (
                    <li
                      key={match.id}
                      data-testid={`court-unassigned-row-${match.id}`}
                      className="rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-2 flex-wrap text-[11px]">
                          <span className="font-bold text-emerald-400">{match.roundName}</span>
                          {renderCategoryBadge(match.categoryId)}
                          {live?.status === 'live' && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-black bg-rose-500/20 text-rose-300 border border-rose-500/40 inline-flex items-center gap-1">
                              <Radio className="w-2.5 h-2.5 animate-pulse" />
                              Đang đấu (chưa gắn sân)
                            </span>
                          )}
                          <span className="inline-flex items-center gap-1 text-slate-400 font-mono">
                            <Clock className="w-3 h-3" />
                            {matchTimeLabel(match.scheduledAt) || 'Chưa xếp giờ'}
                          </span>
                          <span className="text-slate-500">
                            TT: {match.assignedRefereeName || 'Chưa phân công'}
                          </span>
                        </div>
                        <p className="text-sm font-bold text-white break-words">
                          {teamName(match.team1Id, 'Chờ xác định')}{' '}
                          <span className="text-slate-500 font-bold">vs</span>{' '}
                          {teamName(match.team2Id, 'Chờ xác định')}
                        </p>
                        {rowError?.matchId === match.id && (
                          <p className="text-[11px] font-semibold text-rose-400 flex items-start gap-1.5">
                            <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                            <span>{rowError.message}</span>
                          </p>
                        )}
                      </div>
                      {isClubAdmin && !isTournamentCompleted && (
                        <button
                          type="button"
                          disabled={!canAssignNow}
                          onClick={() => openAssignModal({ matchId: match.id })}
                          data-testid={`court-unassigned-assign-${match.id}`}
                          className="shrink-0 inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-emerald-600/90 hover:bg-emerald-500 text-white text-[11px] font-bold transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          <ChevronRight className="w-3.5 h-3.5" />
                          Xếp vào sân
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </>
      )}

      {assignTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="court-assign-title"
          data-testid="court-assign-modal"
        >
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 id="court-assign-title" className="text-lg font-bold text-white flex items-center gap-2">
                <MapPin className="w-5 h-5 text-emerald-400" />
                Xếp Trận Vào Sân
              </h3>
              <button
                type="button"
                onClick={() => {
                  if (assigning) return;
                  setAssignTarget(null);
                  setAssignError(null);
                }}
                disabled={assigning}
                className="p-1 text-slate-400 hover:text-white rounded-lg cursor-pointer disabled:opacity-50"
                aria-label="Đóng"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {assignError && (
              <div
                className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs font-semibold flex items-start gap-2"
                data-testid="court-assign-error"
                role="alert"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span className="break-words">{assignError}</span>
              </div>
            )}

            <form onSubmit={handleSubmitAssign} noValidate className="space-y-4">
              <fieldset disabled={assigning} className="space-y-4">
                <div>
                  <label className="text-xs font-bold text-slate-400 block mb-1">Trận Đấu</label>
                  <select
                    value={assignTarget.matchId}
                    onChange={(e) => handleModalMatchChange(e.target.value)}
                    data-testid="court-assign-match"
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                  >
                    {pendingMatches.map((match) => (
                      <option key={match.id} value={match.id}>
                        {match.roundName} — {teamName(match.team1Id, 'Chờ xác định')} vs {teamName(match.team2Id, 'Chờ xác định')}
                        {match.courtName ? ` (${match.courtName})` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-bold text-slate-400 block mb-1">Sân Thi Đấu *</label>
                    <select
                      value={assignTarget.courtId ? String(assignTarget.courtId) : ''}
                      onChange={(e) => {
                        setAssignTarget((prev) => (prev ? { ...prev, courtId: Number(e.target.value) } : prev));
                        setAssignError(null);
                      }}
                      data-testid="court-assign-court"
                      className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                    >
                      {courts.map((court) => (
                        <option key={court.id} value={court.id}>{court.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-400 block mb-1">Giờ Thi Đấu Dự Kiến</label>
                    <input
                      type="time"
                      value={assignTarget.scheduledAt}
                      onChange={(e) => {
                        setAssignTarget((prev) => (prev ? { ...prev, scheduledAt: e.target.value } : prev));
                        setAssignError(null);
                      }}
                      data-testid="court-assign-time"
                      className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-400 block mb-1">Trọng Tài Phụ Trách</label>
                  <select
                    value={assignTarget.refereeId}
                    onChange={(e) => {
                      setAssignTarget((prev) => (prev ? { ...prev, refereeId: e.target.value } : prev));
                      setAssignError(null);
                    }}
                    data-testid="court-assign-referee"
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="">Chưa phân công</option>
                    {(() => {
                      const selectedMatch = matches.find((row) => row.id === assignTarget.matchId);
                      const keepId = selectedMatch?.assignedRefereeId;
                      const keepName = selectedMatch?.assignedRefereeName;
                      if (keepId && keepName && !referees.some((referee) => referee.refereeId === keepId)) {
                        return <option value={keepId}>{keepName}</option>;
                      }
                      return null;
                    })()}
                    {referees.map((referee) => (
                      <option key={referee.refereeId} value={referee.refereeId}>
                        {referee.fullName}
                      </option>
                    ))}
                  </select>
                  {referees.length === 0 && (
                    <p className="text-[11px] text-slate-500 mt-1">
                      Chưa có trọng tài tham gia giải — tạo link mời ở tab Thông Tin. Bạn vẫn có thể lưu lịch sân trước.
                    </p>
                  )}
                </div>

                <p className="text-[11px] text-slate-500">
                  Hệ thống tự kiểm tra: một đội không thể thi đấu đồng thời 2 sân và một sân không xếp 2 trận
                  trùng giờ hoặc cách nhau dưới 10 phút. Nếu vi phạm, thông báo lỗi sẽ hiện ngay tại đây.
                </p>

                <div className="flex items-center justify-end gap-3 pt-2">
                  <button
                    type="button"
                    disabled={assigning}
                    onClick={() => {
                      setAssignTarget(null);
                      setAssignError(null);
                    }}
                    data-testid="court-assign-cancel"
                    className="px-4 py-2 rounded-lg bg-slate-800 text-slate-300 text-xs font-bold hover:bg-slate-700 cursor-pointer disabled:opacity-50"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={assigning}
                    data-testid="court-assign-submit"
                    className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                  >
                    {assigning ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Đang lưu...
                      </>
                    ) : (
                      'Lưu Xếp Sân'
                    )}
                  </button>
                </div>
              </fieldset>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
