import React, { useMemo } from 'react';
import {
  Tournament,
  TournamentGroup,
  TournamentTeam,
  TournamentMatch,
} from '../types/index.ts';
import { Trophy, Plus, Edit3, CheckCircle2, Clock, Award, GitBranch } from 'lucide-react';
import { sortGroupStandings } from '../utils/standings.ts';

export interface KnockoutMatchDraft {
  stage: 'group' | 'quarter_final' | 'semi_final' | 'final' | 'third_place';
  roundName: string;
  team1Id?: number | null;
  team2Id?: number | null;
  orderIndex: number;
}

interface KnockoutBracketProps {
  tournament: Tournament;
  groups: TournamentGroup[];
  teams: TournamentTeam[];
  matches: TournamentMatch[];
  isClubAdmin: boolean;
  onRecordMatch: (match: TournamentMatch) => void;
  onCreateMatch?: (draft: KnockoutMatchDraft) => void;
}

interface BracketSlotData {
  match: TournamentMatch | null;
  label: string;
  stage: 'quarter_final' | 'semi_final' | 'final' | 'third_place';
  orderIndex: number;
  team1Name: string;
  team2Name: string;
  team1Id: number | null;
  team2Id: number | null;
  team1IsProjected?: boolean;
  team2IsProjected?: boolean;
}

function parseScoresPerSide(score: string | null): { t1: string[]; t2: string[] } | null {
  if (!score || score === 'Chưa đấu') return null;
  const sets = score
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const t1: string[] = [];
  const t2: string[] = [];

  for (const s of sets) {
    const parts = s.split('-').map((p) => p.trim());
    if (parts.length === 2 && /^\d+$/.test(parts[0]) && /^\d+$/.test(parts[1])) {
      t1.push(parts[0]);
      t2.push(parts[1]);
    }
  }
  if (t1.length === 0) return null;
  return { t1, t2 };
}

function formatTeamLabel(
  teamId: number | null | undefined,
  teamsMap: Map<number, TournamentTeam>,
  fallback: string
): { name: string; isProjected: boolean } {
  if (teamId && teamsMap.has(teamId)) {
    return { name: teamsMap.get(teamId)!.name, isProjected: false };
  }
  return { name: fallback, isProjected: true };
}

const BracketMatchCard: React.FC<{
  slot: BracketSlotData;
  isFinal?: boolean;
  isThirdPlace?: boolean;
  isClubAdmin: boolean;
  onRecordMatch: (match: TournamentMatch) => void;
  onCreateMatch?: (draft: KnockoutMatchDraft) => void;
  scoreEntryLocked?: boolean;
  scoreLockReason?: string | null;
  scheduleLocked?: boolean;
}> = ({
  slot,
  isFinal,
  isThirdPlace,
  isClubAdmin,
  onRecordMatch,
  onCreateMatch,
  scoreEntryLocked = false,
  scoreLockReason = null,
  scheduleLocked = false,
}) => {
  const { match } = slot;
  const isCompleted = match?.status === 'completed';
  const parsed = match ? parseScoresPerSide(match.score) : null;
  const winnerId = match?.winnerTeamId ?? null;

  const t1Won = Boolean(isCompleted && winnerId && slot.team1Id && winnerId === slot.team1Id);
  const t2Won = Boolean(isCompleted && winnerId && slot.team2Id && winnerId === slot.team2Id);
  const hasBothTeams = Boolean(slot.team1Id && slot.team2Id);
  const recordLocked = scoreEntryLocked || (!isCompleted && !hasBothTeams);
  const recordLockReason = !isCompleted && !hasBothTeams
    ? 'Trận đấu chưa đủ hai đội để bắt đầu.'
    : scoreEntryLocked
      ? scoreLockReason
      : null;

  const borderStyle = isFinal
    ? isCompleted
      ? 'border-amber-400/70 bg-slate-900'
      : 'border-amber-500/40 bg-slate-900'
    : isCompleted
      ? 'border-emerald-500/50 bg-slate-900'
      : 'border-slate-800 bg-slate-900/95';

  return (
    <div
      className={`w-full min-w-[235px] rounded-xl border ${borderStyle} overflow-hidden transition-colors`}
    >
      <div className="px-3 py-1.5 bg-slate-950/80 border-b border-slate-800/90 flex items-center justify-between gap-2 text-[11px]">
        <span
          className={`font-bold truncate ${
            isFinal
              ? 'text-amber-400'
              : isThirdPlace
                ? 'text-orange-400'
                : 'text-slate-300'
          }`}
        >
          {match?.roundName || slot.label}
        </span>

        {isCompleted ? (
          <span className="inline-flex items-center gap-1 text-emerald-400 font-semibold shrink-0">
            <CheckCircle2 className="w-3 h-3" />
            <span>Xong</span>
          </span>
        ) : match ? (
          <span className="inline-flex items-center gap-1 text-amber-400 font-semibold shrink-0">
            <Clock className="w-3 h-3" />
            <span>{match.scheduledAt || 'Chờ đấu'}</span>
          </span>
        ) : (
          <span className="text-slate-500 font-medium shrink-0">Chưa xếp cặp</span>
        )}
      </div>

      <div className="divide-y divide-slate-800/80">
        <div
          className={`px-3 py-2 flex items-center justify-between gap-2 ${
            t1Won ? 'bg-emerald-500/10' : ''
          }`}
        >
          <span
            className={`text-xs truncate ${
              t1Won
                ? 'text-emerald-300 font-extrabold'
                : slot.team1IsProjected
                  ? 'text-slate-500 italic'
                  : isCompleted
                    ? 'text-slate-400 font-medium'
                    : 'text-slate-100 font-semibold'
            }`}
            title={slot.team1Name}
          >
            {slot.team1Name}
          </span>
          <div className="flex items-center gap-1.5 shrink-0 font-mono tabular-nums text-xs">
            {parsed ? (
              parsed.t1.map((pt, idx) => (
                <span
                  key={idx}
                  className={`min-w-[18px] text-right font-bold ${
                    t1Won ? 'text-emerald-400' : 'text-slate-400'
                  }`}
                >
                  {pt}
                </span>
              ))
            ) : (
              <span className="text-slate-600">-</span>
            )}
          </div>
        </div>

        <div
          className={`px-3 py-2 flex items-center justify-between gap-2 ${
            t2Won ? 'bg-emerald-500/10' : ''
          }`}
        >
          <span
            className={`text-xs truncate ${
              t2Won
                ? 'text-emerald-300 font-extrabold'
                : slot.team2IsProjected
                  ? 'text-slate-500 italic'
                  : isCompleted
                    ? 'text-slate-400 font-medium'
                    : 'text-slate-100 font-semibold'
            }`}
            title={slot.team2Name}
          >
            {slot.team2Name}
          </span>
          <div className="flex items-center gap-1.5 shrink-0 font-mono tabular-nums text-xs">
            {parsed ? (
              parsed.t2.map((pt, idx) => (
                <span
                  key={idx}
                  className={`min-w-[18px] text-right font-bold ${
                    t2Won ? 'text-emerald-400' : 'text-slate-400'
                  }`}
                >
                  {pt}
                </span>
              ))
            ) : (
              <span className="text-slate-600">-</span>
            )}
          </div>
        </div>
      </div>

      {isClubAdmin && match && (
        <div className="px-3 py-1.5 bg-slate-950/60 border-t border-slate-800/80 flex justify-end">
          <button
            type="button"
            onClick={() => onRecordMatch(match)}
            disabled={recordLocked}
            title={recordLockReason || undefined}
            className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-400 hover:text-emerald-300 disabled:text-slate-500 disabled:cursor-not-allowed disabled:hover:text-slate-500 transition cursor-pointer"
          >
            <Edit3 className="w-3 h-3" />
            <span>
              {isCompleted
                ? 'Sửa Tỉ Số'
                : !hasBothTeams
                  ? 'Chờ xác định đội'
                  : scoreEntryLocked
                    ? 'Chưa mở tỉ số'
                    : 'Bắt Đầu Trận'}
            </span>
          </button>
        </div>
      )}

      {isClubAdmin && !match && onCreateMatch && !scheduleLocked && (
        <div className="px-3 py-1.5 bg-slate-950/60 border-t border-slate-800/80 flex justify-end">
          <button
            type="button"
            onClick={() =>
              onCreateMatch({
                stage: slot.stage,
                roundName: slot.label,
                team1Id: slot.team1Id,
                team2Id: slot.team2Id,
                orderIndex: slot.orderIndex,
              })
            }
            className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-400 hover:text-amber-300 transition cursor-pointer"
          >
            <Plus className="w-3 h-3" />
            <span>Xếp Cặp Trận Này</span>
          </button>
        </div>
      )}
    </div>
  );
};

const PairConnector: React.FC<{
  topDone: boolean;
  bottomDone: boolean;
}> = ({ topDone, bottomDone }) => {
  const anyDone = topDone || bottomDone;
  return (
    <div className="relative w-8 sm:w-10 h-full min-h-[120px] shrink-0">
      <div
        className={`absolute left-0 right-1/2 top-1/4 bottom-1/2 border-t-2 border-r-2 rounded-tr-sm ${
          topDone ? 'border-emerald-500/80' : 'border-slate-700'
        }`}
      />
      <div
        className={`absolute left-0 right-1/2 top-1/2 bottom-1/4 border-b-2 border-r-2 rounded-br-sm ${
          bottomDone ? 'border-emerald-500/80' : 'border-slate-700'
        }`}
      />
      <div
        className={`absolute left-1/2 right-0 top-1/2 border-t-2 ${
          anyDone ? 'border-emerald-500/80' : 'border-slate-700'
        }`}
      />
    </div>
  );
};

export const KnockoutBracket: React.FC<KnockoutBracketProps> = ({
  tournament,
  groups,
  teams,
  matches,
  isClubAdmin,
  onRecordMatch,
  onCreateMatch,
}) => {
  const teamsMap = useMemo(() => {
    const map = new Map<number, TournamentTeam>();
    teams.forEach((t) => map.set(t.id, t));
    return map;
  }, [teams]);

  const groupMatches = useMemo(() => matches.filter((m) => m.stage === 'group'), [matches]);
  const qfMatches = useMemo(
    () => matches.filter((m) => m.stage === 'quarter_final').sort((a, b) => a.orderIndex - b.orderIndex),
    [matches]
  );
  const sfMatches = useMemo(
    () => matches.filter((m) => m.stage === 'semi_final').sort((a, b) => a.orderIndex - b.orderIndex),
    [matches]
  );
  const finalMatches = useMemo(
    () => matches.filter((m) => m.stage === 'final').sort((a, b) => a.orderIndex - b.orderIndex),
    [matches]
  );
  const thirdMatches = useMemo(
    () => matches.filter((m) => m.stage === 'third_place').sort((a, b) => a.orderIndex - b.orderIndex),
    [matches]
  );

  const tournamentStatus = tournament.status || 'scheduled';
  const isGroupKnockout = tournament.format === 'group_stage_knockout';
  const isTournamentScheduled = tournamentStatus === 'scheduled' || tournamentStatus === 'draft';
  const isTournamentCompleted = tournamentStatus === 'completed';
  const scoreLockReason = isTournamentScheduled
    ? "Giải đấu chưa bắt đầu. Vui lòng bấm 'Bắt Đầu Giải' trước khi bắt đầu trận."
    : null;

  // Projected top teams per group (for helpful empty-bracket previews)
  const projectedGroupQualifiers = useMemo(() => {
    return groups.map((g) => {
      const sorted = sortGroupStandings(
        teams.filter((t) => t.groupId === g.id),
        matches
      );
      return {
        groupName: g.name,
        first: sorted[0] || null,
        second: sorted[1] || null,
      };
    });
  }, [groups, teams, matches]);

  // Bracket depth derives from the actual number of qualified teams, not from raw team count.
  // group_stage_knockout sends 2 qualifiers per seated group; a single group of 2+ teams
  // therefore goes straight to the final, 2 groups start at semifinals, 4 groups at quarterfinals.
  const knockoutBracketSize = useMemo(() => {
    if (tournament.format === 'knockout') {
      if (teams.length < 2) return 0;
      return teams.length > 4 ? 8 : teams.length > 2 ? 4 : 2;
    }
    if (tournament.format === 'group_stage_knockout') {
      const seatedGroups = groups.filter((g) => teams.some((t) => t.groupId === g.id));
      const qualifiers = Math.min(seatedGroups.length * 2, teams.length);
      if (qualifiers >= 2) return qualifiers > 4 ? 8 : qualifiers > 2 ? 4 : 2;
    }
    return 0;
  }, [tournament.format, groups, teams]);

  const showQuarterFinals = qfMatches.length > 0 || knockoutBracketSize === 8;
  const showSemiFinals = showQuarterFinals || sfMatches.length > 0 || knockoutBracketSize === 4;

  const qfSlots: BracketSlotData[] = useMemo(() => {
    if (!showQuarterFinals) return [];
    const groupLabel = (index: number) =>
      groups[index]?.name || `Bảng ${String.fromCharCode(65 + index)}`;
    return [0, 1, 2, 3].map((idx) => {
      const m = qfMatches[idx] || null;
      let fallback1 = 'Chờ xác định';
      let fallback2 = 'Chờ xác định';
      if (isGroupKnockout && groups.length >= 4) {
        const pairIndex = Math.floor(idx / 2);
        const firstGroup = groupLabel(pairIndex * 2);
        const secondGroup = groupLabel(pairIndex * 2 + 1);
        if (idx % 2 === 0) {
          fallback1 = `Nhất ${firstGroup}`;
          fallback2 = `Nhì ${secondGroup}`;
        } else {
          fallback1 = `Nhất ${secondGroup}`;
          fallback2 = `Nhì ${firstGroup}`;
        }
      }
      const t1 = formatTeamLabel(m?.team1Id, teamsMap, fallback1);
      const t2 = formatTeamLabel(m?.team2Id, teamsMap, fallback2);
      return {
        match: m,
        label: `Tứ Kết ${idx + 1}`,
        stage: 'quarter_final',
        orderIndex: 10 + idx,
        team1Name: t1.name,
        team2Name: t2.name,
        team1Id: m?.team1Id ?? null,
        team2Id: m?.team2Id ?? null,
        team1IsProjected: t1.isProjected,
        team2IsProjected: t2.isProjected,
      };
    });
  }, [showQuarterFinals, qfMatches, teamsMap, groups, isGroupKnockout]);

  const sfSlots: BracketSlotData[] = useMemo(() => {
    if (!showSemiFinals) return [];
    return [0, 1].map((idx) => {
      const m = sfMatches[idx] || null;
      let fallback1 = 'Chờ xác định';
      let fallback2 = 'Chờ xác định';

      if (showQuarterFinals) {
        fallback1 = `Thắng Tứ Kết ${idx * 2 + 1}`;
        fallback2 = `Thắng Tứ Kết ${idx * 2 + 2}`;
      } else if (isGroupKnockout && groups.length >= 2) {
        const firstGroup = groups[0].name;
        const secondGroup = groups[1].name;
        if (idx === 0) {
          fallback1 = `Nhất ${firstGroup}`;
          fallback2 = `Nhì ${secondGroup}`;
        } else {
          fallback1 = `Nhất ${secondGroup}`;
          fallback2 = `Nhì ${firstGroup}`;
        }
      }

      const t1 = formatTeamLabel(m?.team1Id, teamsMap, fallback1);
      const t2 = formatTeamLabel(m?.team2Id, teamsMap, fallback2);

      return {
        match: m,
        label: `Bán Kết ${idx + 1}`,
        stage: 'semi_final',
        orderIndex: 20 + idx,
        team1Name: t1.name,
        team2Name: t2.name,
        team1Id: m?.team1Id ?? null,
        team2Id: m?.team2Id ?? null,
        team1IsProjected: t1.isProjected,
        team2IsProjected: t2.isProjected,
      };
    });
  }, [showSemiFinals, sfMatches, showQuarterFinals, groups, isGroupKnockout, teamsMap]);

  const finalSlot: BracketSlotData = useMemo(() => {
    const m = finalMatches[0] || null;
    let fallback1 = 'Chờ xác định';
    let fallback2 = 'Chờ xác định';

    if (showSemiFinals) {
      fallback1 = 'Thắng Bán Kết 1';
      fallback2 = 'Thắng Bán Kết 2';
    } else if (isGroupKnockout && groups.length === 1) {
      const onlyGroup = groups[0].name;
      fallback1 = `Nhất ${onlyGroup}`;
      fallback2 = `Nhì ${onlyGroup}`;
    } else if (isGroupKnockout && groups.length >= 2) {
      fallback1 = `Nhất ${groups[0].name}`;
      fallback2 = `Nhất ${groups[1].name}`;
    }

    const t1 = formatTeamLabel(m?.team1Id, teamsMap, fallback1);
    const t2 = formatTeamLabel(m?.team2Id, teamsMap, fallback2);

    return {
      match: m,
      label: 'Chung Kết Vô Địch',
      stage: 'final',
      orderIndex: 30,
      team1Name: t1.name,
      team2Name: t2.name,
      team1Id: m?.team1Id ?? null,
      team2Id: m?.team2Id ?? null,
      team1IsProjected: t1.isProjected,
      team2IsProjected: t2.isProjected,
    };
  }, [finalMatches, showSemiFinals, groups, isGroupKnockout, teamsMap]);

  const thirdPlaceSlot: BracketSlotData | null = useMemo(() => {
    if (thirdMatches.length === 0) return null;
    const m = thirdMatches[0];
    const t1 = formatTeamLabel(m.team1Id, teamsMap, 'Chờ đội');
    const t2 = formatTeamLabel(m.team2Id, teamsMap, 'Chờ đội');
    return {
      match: m,
      label: 'Tranh Hạng Ba',
      stage: 'third_place',
      orderIndex: 31,
      team1Name: t1.name,
      team2Name: t2.name,
      team1Id: m.team1Id ?? null,
      team2Id: m.team2Id ?? null,
      team1IsProjected: t1.isProjected,
      team2IsProjected: t2.isProjected,
    };
  }, [thirdMatches, teamsMap]);

  const championDisplayName = useMemo(() => {
    const winnerId = finalSlot.match?.winnerTeamId;
    if (winnerId && teamsMap.has(winnerId)) {
      return teamsMap.get(winnerId)!.name;
    }
    if (tournament.championTeam && tournament.championTeam !== 'Chờ xác định') {
      return tournament.championTeam;
    }
    return 'Đang chờ nhà vô địch';
  }, [finalSlot, teamsMap, tournament.championTeam]);

  const isChampionDecided =
    Boolean(finalSlot.match?.winnerTeamId) ||
    Boolean(tournament.championTeam && tournament.championTeam !== 'Chờ xác định');

  const expectedKnockoutMatches = useMemo(() => {
    if (tournament.format === 'knockout') {
      const count = teams.filter((team) => !team.isPending).length;
      if (count < 2 || count > 8) return 0;
      const size = count > 4 ? 8 : count > 2 ? 4 : 2;
      return size - 1;
    }
    if (tournament.format === 'group_stage_knockout') {
      if (groups.length === 1) return 1;
      if (groups.length === 2) return 3;
      if (groups.length === 4) return 7;
      return knockoutBracketSize > 0 ? knockoutBracketSize - 1 : 0;
    }
    return 0;
  }, [tournament.format, teams, groups.length, knockoutBracketSize]);

  const knockoutMatches = useMemo(
    () =>
      matches.filter(
        (m) => m.stage === 'quarter_final' || m.stage === 'semi_final' || m.stage === 'final'
      ),
    [matches]
  );
  const completedGroupCount = groupMatches.filter((m) => m.status === 'completed').length;
  const completedKnockoutCount = knockoutMatches.filter((m) => m.status === 'completed').length;
  const totalKnockoutMatches = expectedKnockoutMatches > 0 ? expectedKnockoutMatches : knockoutMatches.length;
  const completedQfCount = qfMatches.filter((m) => m.status === 'completed').length;
  const completedSfCount = sfMatches.filter((m) => m.status === 'completed').length;
  const expectedQfTotal = Math.max(qfMatches.length, knockoutBracketSize === 8 ? 4 : 0);
  const expectedSfTotal = Math.max(
    sfMatches.length,
    knockoutBracketSize >= 4 || showQuarterFinals ? 2 : 0
  );

  const progressSteps = [
    ...(tournament.format !== 'knockout'
      ? [
          {
            label: 'Vòng Bảng',
            detail:
              groupMatches.length > 0
                ? `${completedGroupCount}/${groupMatches.length} trận`
                : 'Chưa có trận',
            done: groupMatches.length > 0 && completedGroupCount === groupMatches.length,
            active: groupMatches.length > 0 && completedGroupCount < groupMatches.length,
          },
        ]
      : []),
    ...(showQuarterFinals
      ? [
          {
            label: 'Tứ Kết',
            detail: `${completedQfCount}/${expectedQfTotal} trận`,
            done: expectedQfTotal > 0 && completedQfCount === expectedQfTotal,
            active: qfMatches.some((m) => m.status === 'pending'),
          },
        ]
      : []),
    ...(showSemiFinals
      ? [
          {
            label: 'Bán Kết',
            detail: `${completedSfCount}/${expectedSfTotal} trận`,
            done: expectedSfTotal > 0 && completedSfCount === expectedSfTotal,
            active: sfMatches.some((m) => m.status === 'pending'),
          },
        ]
      : []),
    {
      label: 'Chung Kết',
      detail: finalSlot.match?.status === 'completed' ? 'Đã có kết quả' : finalSlot.match ? 'Chờ đấu' : 'Chưa xếp cặp',
      done: finalSlot.match?.status === 'completed',
      active: finalSlot.match?.status === 'pending',
    },
    {
      label: 'Vô Địch',
      detail: isChampionDecided ? championDisplayName : 'Chờ xác định',
      done: isChampionDecided,
      active: false,
    },
  ];

  // If strictly round_robin and no knockout matches added yet, show clear empty prompt with optional button
  if (tournament.format === 'round_robin' && knockoutMatches.length === 0) {
    return (
      <div className="bg-slate-900/90 rounded-2xl border border-slate-800 p-6 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <h3 className="text-lg font-extrabold text-white flex items-center gap-2">
              <GitBranch className="w-5 h-5 text-emerald-400" />
              <span>Sơ Đồ Vòng Loại Trực Tiếp (Knockout)</span>
            </h3>
            <p className="text-xs text-slate-400">
              {isClubAdmin
                ? 'Giải đấu hiện đang chạy thể thức Vòng tròn tính điểm. Thêm trận Bán kết hoặc Chung kết nếu bạn muốn mở vòng tranh cúp.'
                : 'Giải đấu hiện đang chạy thể thức Vòng tròn tính điểm. Vòng loại trực tiếp sẽ hiển thị khi Admin CLB mở trận tranh cúp.'}
            </p>
          </div>
          {isClubAdmin && onCreateMatch && !isTournamentCompleted && (
            <button
              type="button"
              onClick={() =>
                onCreateMatch({
                  stage: 'final',
                  roundName: 'Chung Kết Vô Địch',
                  orderIndex: matches.length + 1,
                })
              }
              className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-emerald-400 transition cursor-pointer whitespace-nowrap self-start"
            >
              + Tạo Trận Chung Kết
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="bg-slate-900/90 rounded-2xl border border-slate-800 p-5 sm:p-6 shadow-xl space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="space-y-1">
          <h3 className="text-lg sm:text-xl font-extrabold text-white flex items-center gap-2">
            <GitBranch className="w-5 h-5 text-emerald-400 shrink-0" />
            <span>Sơ Đồ Thi Đấu &amp; Tiến Độ Giải</span>
          </h3>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 font-mono tabular-nums">
            {totalKnockoutMatches > 0 ? (
              <span>
                Vòng loại trực tiếp: {completedKnockoutCount}/{totalKnockoutMatches} trận hoàn thành
              </span>
            ) : (
              <span>Chưa có vòng loại trực tiếp</span>
            )}
            {groupMatches.length > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span>Vòng bảng: {completedGroupCount}/{groupMatches.length} trận</span>
              </>
            )}
          </div>
          {isClubAdmin && isTournamentScheduled && (
            <p className="text-[11px] text-amber-300/90">
              Giải đấu chưa bắt đầu. Admin vẫn có thể xếp trận vào sân, phân công trọng tài và đặt giờ dự kiến;
              nhập kết quả và nút bắt đầu trận sẽ khả dụng sau khi bấm &quot;Bắt Đầu Giải&quot;.
            </p>
          )}
          {isClubAdmin && isTournamentCompleted && (
            <p className="text-[11px] text-emerald-300/90">
              Giải đấu đã kết thúc — chỉ có thể sửa tỉ số trận đấu, không thể thêm trận hoặc xếp lịch mới.
            </p>
          )}
        </div>

        {isClubAdmin && onCreateMatch && !isTournamentCompleted && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                onCreateMatch({
                  stage: showQuarterFinals ? 'quarter_final' : showSemiFinals ? 'semi_final' : 'final',
                  roundName: showQuarterFinals ? 'Tứ Kết' : showSemiFinals ? 'Bán Kết' : 'Chung Kết',
                  orderIndex: matches.length + 1,
                })
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-emerald-400 transition cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Thêm Trận Vòng Loại</span>
            </button>
          </div>
        )}
      </div>

      {/* Stage Progress Stepper */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:flex lg:items-stretch gap-2.5">
        {progressSteps.map((step, idx) => (
          <div
            key={step.label}
            className={`flex-1 rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-2 ${
              step.done
                ? 'border-emerald-500/40 bg-emerald-950/20'
                : step.active
                  ? 'border-amber-500/40 bg-amber-950/15'
                  : 'border-slate-800 bg-slate-950/70'
            }`}
          >
            <div className="min-w-0">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                0{idx + 1} · {step.label}
              </div>
              <div
                className={`text-xs font-bold truncate mt-0.5 ${
                  step.done ? 'text-emerald-400' : step.active ? 'text-amber-300' : 'text-slate-300'
                }`}
                title={step.detail}
              >
                {step.detail}
              </div>
            </div>
            {step.done ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : step.active ? (
              <Clock className="w-4 h-4 text-amber-400 shrink-0" />
            ) : (
              <Award className="w-4 h-4 text-slate-600 shrink-0" />
            )}
          </div>
        ))}
      </div>

      {/* Visual Horizontal Bracket Tree */}
      <div className="overflow-x-auto pb-2">
        <div className="min-w-max">
          {showQuarterFinals ? (
            /* 3-Round Bracket: Quarter-finals -> Semi-finals -> Final -> Champion */
            <div className="space-y-3">
              <div className="flex items-center text-[11px] font-bold uppercase tracking-wider text-slate-400">
                <div className="w-[240px] text-center">Tứ Kết</div>
                <div className="w-8 sm:w-10" />
                <div className="w-[240px] text-center">Bán Kết</div>
                <div className="w-8 sm:w-10" />
                <div className="w-[240px] text-center text-amber-400">Chung Kết</div>
                <div className="w-8" />
                <div className="w-[210px] text-center text-amber-400">Nhà Vô Địch</div>
              </div>

              <div className="grid grid-flow-col grid-rows-4 auto-cols-max items-stretch gap-y-3">
                {/* Col 1: 4 Quarter-finals */}
                {qfSlots.map((slot) => (
                  <div key={slot.orderIndex} className="w-[240px] flex items-center">
                    <BracketMatchCard
                      slot={slot}
                      isClubAdmin={isClubAdmin}
                      onRecordMatch={onRecordMatch}
                      onCreateMatch={onCreateMatch}
                      scoreEntryLocked={isTournamentScheduled}
                      scoreLockReason={scoreLockReason}
                      scheduleLocked={isTournamentCompleted}
                    />
                  </div>
                ))}

                {/* Connector QF -> SF */}
                <div className="row-span-2 flex items-center">
                  <PairConnector
                    topDone={qfSlots[0]?.match?.status === 'completed'}
                    bottomDone={qfSlots[1]?.match?.status === 'completed'}
                  />
                </div>
                <div className="row-span-2 flex items-center">
                  <PairConnector
                    topDone={qfSlots[2]?.match?.status === 'completed'}
                    bottomDone={qfSlots[3]?.match?.status === 'completed'}
                  />
                </div>

                {/* Col 2: 2 Semi-finals */}
                {sfSlots.map((slot) => (
                  <div key={slot.orderIndex} className="row-span-2 w-[240px] flex items-center">
                    <BracketMatchCard
                      slot={slot}
                      isClubAdmin={isClubAdmin}
                      onRecordMatch={onRecordMatch}
                      onCreateMatch={onCreateMatch}
                      scoreEntryLocked={isTournamentScheduled}
                      scoreLockReason={scoreLockReason}
                      scheduleLocked={isTournamentCompleted}
                    />
                  </div>
                ))}

                {/* Connector SF -> Final */}
                <div className="row-span-4 flex items-center">
                  <PairConnector
                    topDone={sfSlots[0]?.match?.status === 'completed'}
                    bottomDone={sfSlots[1]?.match?.status === 'completed'}
                  />
                </div>

                {/* Col 3: Final */}
                <div className="row-span-4 w-[240px] flex items-center">
                  <BracketMatchCard
                    slot={finalSlot}
                    isFinal
                    isClubAdmin={isClubAdmin}
                    onRecordMatch={onRecordMatch}
                    onCreateMatch={onCreateMatch}
                    scoreEntryLocked={isTournamentScheduled}
                    scoreLockReason={scoreLockReason}
                    scheduleLocked={isTournamentCompleted}
                  />
                </div>

                {/* Connector Final -> Champion */}
                <div className="row-span-4 w-8 flex items-center">
                  <div
                    className={`w-full border-t-2 ${
                      isChampionDecided ? 'border-amber-400' : 'border-slate-700'
                    }`}
                  />
                </div>

                {/* Col 4: Champion Box */}
                <div className="row-span-4 w-[210px] flex items-center">
                  <ChampionNode
                    name={championDisplayName}
                    decided={isChampionDecided}
                    prize={tournament.prizePool}
                  />
                </div>
              </div>
            </div>
          ) : showSemiFinals ? (
            /* 2-Round Bracket: Semi-finals -> Final -> Champion */
            <div className="space-y-3">
              <div className="flex items-center text-[11px] font-bold uppercase tracking-wider text-slate-400">
                <div className="w-[250px] text-center">Bán Kết</div>
                <div className="w-8 sm:w-10" />
                <div className="w-[250px] text-center text-amber-400">Chung Kết</div>
                <div className="w-8" />
                <div className="w-[215px] text-center text-amber-400">Nhà Vô Địch</div>
              </div>

              <div className="grid grid-flow-col grid-rows-2 auto-cols-max items-stretch gap-y-4">
                {sfSlots.map((slot) => (
                  <div key={slot.orderIndex} className="w-[250px] flex items-center">
                    <BracketMatchCard
                      slot={slot}
                      isClubAdmin={isClubAdmin}
                      onRecordMatch={onRecordMatch}
                      onCreateMatch={onCreateMatch}
                      scoreEntryLocked={isTournamentScheduled}
                      scoreLockReason={scoreLockReason}
                      scheduleLocked={isTournamentCompleted}
                    />
                  </div>
                ))}

                <div className="row-span-2 flex items-center">
                  <PairConnector
                    topDone={sfSlots[0]?.match?.status === 'completed'}
                    bottomDone={sfSlots[1]?.match?.status === 'completed'}
                  />
                </div>

                <div className="row-span-2 w-[250px] flex items-center">
                  <BracketMatchCard
                    slot={finalSlot}
                    isFinal
                    isClubAdmin={isClubAdmin}
                    onRecordMatch={onRecordMatch}
                    onCreateMatch={onCreateMatch}
                    scoreEntryLocked={isTournamentScheduled}
                    scoreLockReason={scoreLockReason}
                    scheduleLocked={isTournamentCompleted}
                  />
                </div>

                <div className="row-span-2 w-8 flex items-center">
                  <div
                    className={`w-full border-t-2 ${
                      isChampionDecided ? 'border-amber-400' : 'border-slate-700'
                    }`}
                  />
                </div>

                <div className="row-span-2 w-[215px] flex items-center">
                  <ChampionNode
                    name={championDisplayName}
                    decided={isChampionDecided}
                    prize={tournament.prizePool}
                  />
                </div>
              </div>
            </div>
          ) : (
            /* Direct Final Bracket (Group Winners -> Final -> Champion) */
            <div className="space-y-3">
              <div className="flex items-center text-[11px] font-bold uppercase tracking-wider text-slate-400">
                {projectedGroupQualifiers.length > 0 && (
                  <>
                    <div className="w-[230px] text-center">Vòng Bảng Tuyển Chọn</div>
                    <div className="w-8 sm:w-10" />
                  </>
                )}
                <div className="w-[260px] text-center text-amber-400">Chung Kết</div>
                <div className="w-8 sm:w-10" />
                <div className="w-[220px] text-center text-amber-400">Nhà Vô Địch</div>
              </div>

              <div className="flex items-center">
                {projectedGroupQualifiers.length > 0 && (
                  <>
                    <div className="w-[230px] space-y-3 shrink-0">
                      <div className="rounded-xl border border-slate-800 bg-slate-950/90 px-3.5 py-2.5">
                        <div className="text-[11px] font-bold text-emerald-400">
                          Đại Diện Nhánh 1
                        </div>
                        <div className="text-xs font-bold text-white truncate mt-0.5">
                          {finalSlot.team1Name}
                        </div>
                      </div>
                      <div className="rounded-xl border border-slate-800 bg-slate-950/90 px-3.5 py-2.5">
                        <div className="text-[11px] font-bold text-orange-400">
                          Đại Diện Nhánh 2
                        </div>
                        <div className="text-xs font-bold text-white truncate mt-0.5">
                          {finalSlot.team2Name}
                        </div>
                      </div>
                    </div>

                    <div className="h-[132px] flex items-center">
                      <PairConnector
                        topDone={Boolean(finalSlot.team1Id)}
                        bottomDone={Boolean(finalSlot.team2Id)}
                      />
                    </div>
                  </>
                )}

                <div className="w-[260px] shrink-0">
                  <BracketMatchCard
                    slot={finalSlot}
                    isFinal
                    isClubAdmin={isClubAdmin}
                    onRecordMatch={onRecordMatch}
                    onCreateMatch={onCreateMatch}
                    scoreEntryLocked={isTournamentScheduled}
                    scoreLockReason={scoreLockReason}
                    scheduleLocked={isTournamentCompleted}
                  />
                </div>

                <div className="w-8 sm:w-10 flex items-center shrink-0">
                  <div
                    className={`w-full border-t-2 ${
                      isChampionDecided ? 'border-amber-400' : 'border-slate-700'
                    }`}
                  />
                </div>

                <div className="w-[220px] shrink-0">
                  <ChampionNode
                    name={championDisplayName}
                    decided={isChampionDecided}
                    prize={tournament.prizePool}
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Optional Third-Place Playoff */}
      {thirdPlaceSlot && (
        <div className="pt-4 border-t border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs font-bold text-orange-400 uppercase tracking-wider">
            Trận Tranh Hạng Ba
          </div>
          <div className="w-full sm:w-[280px]">
            <BracketMatchCard
              slot={thirdPlaceSlot}
              isThirdPlace
              isClubAdmin={isClubAdmin}
              onRecordMatch={onRecordMatch}
              onCreateMatch={onCreateMatch}
              scoreEntryLocked={isTournamentScheduled}
              scoreLockReason={scoreLockReason}
              scheduleLocked={isTournamentCompleted}
            />
          </div>
        </div>
      )}
    </div>
  );
};

const ChampionNode: React.FC<{
  name: string;
  decided: boolean;
  prize: string | null;
}> = ({ name, decided, prize }) => (
  <div
    className={`w-full rounded-xl border px-4 py-3.5 text-center space-y-1.5 ${
      decided
        ? 'border-amber-400/80 bg-gradient-to-b from-amber-500/20 to-slate-950'
        : 'border-slate-800 bg-slate-950/80'
    }`}
  >
    <div className="flex justify-center">
      <div
        className={`w-9 h-9 rounded-lg flex items-center justify-center ${
          decided ? 'bg-amber-400 text-slate-950' : 'bg-slate-900 border border-slate-800 text-slate-500'
        }`}
      >
        <Trophy className="w-5 h-5" />
      </div>
    </div>
    <div className="text-[11px] font-bold uppercase tracking-wider text-amber-400">
      Cúp Vô Địch
    </div>
    <div
      className={`text-sm font-extrabold truncate ${
        decided ? 'text-white' : 'text-slate-400 font-semibold'
      }`}
      title={name}
    >
      {name}
    </div>
    {prize && (
      <div className="text-[11px] text-slate-400 truncate" title={prize}>
        {prize}
      </div>
    )}
  </div>
);
