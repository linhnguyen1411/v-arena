import React, { useState, useEffect, useRef } from 'react';
import confetti from 'canvas-confetti';
import { useClub } from '../context/ClubContext.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import {
  Tournament,
  TournamentCategory,
  TournamentGroup,
  TournamentTeam,
  TournamentMatch,
  LiveRules,
  Member,
  PublicConfig,
  ImportPreview,
  ImportGroup,
  ImportTeam,
  ImportSaveGroupInput,
  LiveSnapshot,
  TournamentRefereeRow,
  TournamentCourt,
} from '../types/index.ts';
import { api, getApiErrorMessage, getAuthHeaders } from '../services/api.ts';
import { useLiveStream } from '../hooks/useLiveStream.ts';
import { getRefereeSession } from '../utils/refereeSession.ts';
import { sortGroupStandings } from '../utils/standings.ts';
import { compressTournamentBackground } from '../utils/imageUpload.ts';
import { KnockoutBracket, KnockoutMatchDraft } from './KnockoutBracket.tsx';
import { TournamentBackgroundImage } from './TournamentBackgroundImage.tsx';
import { DateInputVn } from './DateInputVn.tsx';
import { LiveRulesEditor } from './LiveRulesEditor.tsx';
import { TournamentRefereePanel } from './TournamentRefereePanel.tsx';
import { TournamentCourtBoard, CourtAssignmentInput } from './TournamentCourtBoard.tsx';
import { TournamentLiveBoard } from './TournamentLiveBoard.tsx';
import { SearchableSelect } from './SearchableSelect.tsx';
import {
  LiveRulesFormState,
  defaultLiveRulesForSport,
  normalizeLiveRules,
  periodWinner,
  rulesToForm,
  formToApiRules,
  validateRulesForm,
  formatStateScore,
  scoreTextParts,
} from '../utils/liveRules.ts';
import { 
  Trophy, Medal, Plus, Calendar, Award, Sparkles, 
  Users, CheckCircle2, ChevronRight, Edit3, Flame, X, Eye, Loader2, AlertCircle,
  Upload, FileSpreadsheet, Play, Shuffle, Trash2, RotateCcw, Radio, ExternalLink, ShieldCheck,
  MapPin, Clock, MonitorPlay, Download, ImagePlus,
} from 'lucide-react';

type SavingAction =
  | 'create'
  | 'edit'
  | 'delete-tournament'
  | 'team'
  | 'score'
  | 'podium'
  | 'match'
  | 'match-edit'
  | 'match-delete'
  | 'reset-score'
  | null;

const GUEST_PLAYER = '__guest__';
const SPORT_OPTIONS = ['Cầu lông', 'Pickleball', 'Tennis', 'Bóng bàn', 'Khác'];
const MAX_TOURNAMENT_COURTS = 20;
const MAX_COURT_NAME_LENGTH = 80;

type TournamentTab = 'info' | 'teams' | 'courts' | 'live' | 'schedule' | 'standings';
const TOURNAMENT_TABS: TournamentTab[] = ['info', 'teams', 'courts', 'live', 'schedule', 'standings'];

function isTournamentTab(value: string | null): value is TournamentTab {
  return Boolean(value && (TOURNAMENT_TABS as string[]).includes(value));
}

function tabToStep(tab: TournamentTab): 1 | 2 | 3 {
  return tab === 'info' ? 1 : tab === 'teams' ? 2 : 3;
}

function stepToTab(step: 1 | 2 | 3): TournamentTab {
  return step === 1 ? 'info' : step === 2 ? 'teams' : 'schedule';
}

function defaultTabForTournament(status: string | undefined, canViewCourts = false): TournamentTab {
  if (status === 'completed') return 'standings';
  if (status === 'ongoing') return canViewCourts ? 'courts' : 'schedule';
  return 'info';
}

function toTimeInputValue(value?: string | null): string {
  const match = /^(\d{1,2}):(\d{2})(?=$|\s|[^\d])/.exec((value || '').trim());
  if (!match) return '';
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || hours > 23 || minutes > 59) return '';
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function formatMatchTimeDisplay(value?: string | null): string {
  const trimmed = (value || '').trim();
  if (!trimmed) return '';
  const time = toTimeInputValue(trimmed);
  if (!time) return trimmed;
  const match = /^(\d{1,2}):(\d{2})/.exec(trimmed);
  const rest = match ? trimmed.slice(match[0].length).trim() : '';
  return rest ? `${time} ${rest}` : time;
}

function validateCourtRows(rows: Array<{ id?: number; name: string }>): string | null {
  if (rows.length > MAX_TOURNAMENT_COURTS) {
    return `Tối đa ${MAX_TOURNAMENT_COURTS} sân cho mỗi giải đấu.`;
  }
  const seen = new Set<string>();
  for (let i = 0; i < rows.length; i += 1) {
    const name = rows[i].name.trim();
    if (!name) {
      return `Vui lòng nhập tên cho sân thứ ${i + 1} hoặc xóa sân trống.`;
    }
    if (name.length > MAX_COURT_NAME_LENGTH) {
      return `Tên sân "${name.slice(0, 30)}..." quá dài (tối đa ${MAX_COURT_NAME_LENGTH} ký tự).`;
    }
    const key = name.toLocaleLowerCase('vi');
    if (seen.has(key)) {
      return `Tên sân "${name}" bị trùng. Mỗi sân cần một tên riêng.`;
    }
    seen.add(key);
  }
  return null;
}

const MATCH_CONFLICT_WINDOW_MINUTES = 10;

interface ScheduleConflict {
  kind: 'court' | 'team' | 'player' | 'referee';
  message: string;
}

function computeMatchConflicts(
  matches: TournamentMatch[],
  teams: TournamentTeam[],
  courts: TournamentCourt[],
  categoryNameFor: (cid?: number | null) => string,
  members: Member[]
): ScheduleConflict[] {
  const toMinutes = (value?: string | null): number | null => {
    const time = toTimeInputValue(value);
    if (!time) return null;
    const [hours, minutes] = time.split(':').map(Number);
    return hours * 60 + minutes;
  };
  const teamNameById = new Map(teams.map((t) => [t.id, t.name]));
  const teamById = new Map(teams.map((t) => [t.id, t]));
  const memberNameById = new Map(members.map((m) => [m.id, m.name]));
  const courtNameById = new Map(courts.map((c) => [c.id, c.name]));
  const participantsForTeams = (teamIds: number[]) => {
    const memberIds = new Set<number>();
    const guests = new Map<string, string>();
    for (const teamId of teamIds) {
      const team = teamById.get(teamId);
      if (!team) continue;
      if (team.player1Id != null) memberIds.add(team.player1Id);
      if (team.player2Id != null) memberIds.add(team.player2Id);
      for (const [memberId, rawName] of [
        [team.player1Id, team.player1Name],
        [team.player2Id, team.player2Name],
      ] as Array<[number | null, string | null]>) {
        if (memberId != null) continue;
        const name = (rawName || '').trim();
        if (name) guests.set(name.toLocaleLowerCase('vi'), name);
      }
    }
    return { memberIds, guests };
  };
  const items: Array<{ match: TournamentMatch; start: number }> = [];
  for (const match of matches) {
    if (match.status === 'completed') continue;
    const start = toMinutes(match.scheduledAt);
    if (start === null) continue;
    items.push({ match, start });
  }
  const conflicts: ScheduleConflict[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < items.length; i += 1) {
    for (let j = i + 1; j < items.length; j += 1) {
      const a = items[i];
      const b = items[j];
      if (Math.abs(a.start - b.start) >= MATCH_CONFLICT_WINDOW_MINUTES) continue;
      const aTeams = [a.match.team1Id, a.match.team2Id].filter((v): v is number => v != null);
      const bTeams = [b.match.team1Id, b.match.team2Id].filter((v): v is number => v != null);
      const shared = aTeams.find((id) => bTeams.includes(id));
      if (shared != null) {
        const key = `team:${a.match.id}:${b.match.id}`;
        if (!seen.has(key)) {
          seen.add(key);
          conflicts.push({
            kind: 'team',
            message: `Trùng đội "${teamNameById.get(shared) || `#${shared}`}" giữa trận ${a.match.roundName} (${categoryNameFor(a.match.categoryId)}) lúc ${a.match.scheduledAt} và trận ${b.match.roundName} (${categoryNameFor(b.match.categoryId)}) lúc ${b.match.scheduledAt}.`,
          });
        }
      } else {
        const aParts = participantsForTeams(aTeams);
        const bParts = participantsForTeams(bTeams);
        for (const memberId of aParts.memberIds) {
          if (!bParts.memberIds.has(memberId)) continue;
          const key = `player:${memberId}:${a.match.id}:${b.match.id}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const memberName = memberNameById.get(memberId) || `#${memberId}`;
          conflicts.push({
            kind: 'player',
            message: `Trùng vận động viên "${memberName}" giữa trận ${a.match.roundName} (${categoryNameFor(a.match.categoryId)}) lúc ${a.match.scheduledAt} và trận ${b.match.roundName} (${categoryNameFor(b.match.categoryId)}) lúc ${b.match.scheduledAt}. Một vận động viên không thể thi đấu đồng thời 2 trận.`,
          });
        }
        for (const [guestKey, guestName] of aParts.guests) {
          if (!bParts.guests.has(guestKey)) continue;
          const key = `guest:${guestKey}:${a.match.id}:${b.match.id}`;
          if (seen.has(key)) continue;
          seen.add(key);
          conflicts.push({
            kind: 'player',
            message: `Trùng vận động viên khách "${guestName}" giữa trận ${a.match.roundName} (${categoryNameFor(a.match.categoryId)}) lúc ${a.match.scheduledAt} và trận ${b.match.roundName} (${categoryNameFor(b.match.categoryId)}) lúc ${b.match.scheduledAt}. Một vận động viên không thể thi đấu đồng thời 2 trận.`,
          });
        }
      }
      if (a.match.courtId != null && a.match.courtId === b.match.courtId) {
        const key = `court:${a.match.id}:${b.match.id}`;
        if (!seen.has(key)) {
          seen.add(key);
          conflicts.push({
            kind: 'court',
            message: `Trùng sân "${courtNameById.get(a.match.courtId) || `#${a.match.courtId}`}" giữa trận ${a.match.roundName} (${categoryNameFor(a.match.categoryId)}) lúc ${a.match.scheduledAt} và trận ${b.match.roundName} (${categoryNameFor(b.match.categoryId)}) lúc ${b.match.scheduledAt}.`,
          });
        }
      }
      if (
        a.match.assignedRefereeId != null &&
        a.match.assignedRefereeId === b.match.assignedRefereeId
      ) {
        const refereeId = a.match.assignedRefereeId;
        const key = `referee:${refereeId}:${a.match.id}:${b.match.id}`;
        if (!seen.has(key)) {
          seen.add(key);
          const refereeName =
            a.match.assignedRefereeName || b.match.assignedRefereeName || `#${refereeId}`;
          conflicts.push({
            kind: 'referee',
            message: `Trùng trọng tài "${refereeName}" giữa trận ${a.match.roundName} (${categoryNameFor(a.match.categoryId)}) lúc ${a.match.scheduledAt} và trận ${b.match.roundName} (${categoryNameFor(b.match.categoryId)}) lúc ${b.match.scheduledAt}. Một trọng tài không thể điều hành đồng thời 2 trận.`,
          });
        }
      }
    }
  }
  return conflicts;
}

function getFocusStorageKey(clubId: number): string {
  return `varena:startedTournament:${clubId}`;
}

function getStoredFocusTournamentId(clubId: number): number | null {
  try {
    const raw = window.localStorage.getItem(getFocusStorageKey(clubId));
    const id = raw ? Number(raw) : NaN;
    return Number.isFinite(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}

function setStoredFocusTournamentId(clubId: number, tournamentId: number | null) {
  try {
    if (tournamentId) {
      window.localStorage.setItem(getFocusStorageKey(clubId), String(tournamentId));
    } else {
      window.localStorage.removeItem(getFocusStorageKey(clubId));
    }
  } catch {
    // Ignore storage failures (private mode / quota).
  }
}

function readUrlTournamentParams(): { tournament: number | null; step: 1 | 2 | 3 | null; view: TournamentTab | null } {
  try {
    const params = new URLSearchParams(window.location.search);
    const rawId = params.get('tournament');
    const id = rawId ? Number(rawId) : NaN;
    const rawStep = Number(params.get('step'));
    const step = rawStep === 1 || rawStep === 2 || rawStep === 3 ? (rawStep as 1 | 2 | 3) : null;
    const rawView = params.get('view');
    return {
      tournament: Number.isFinite(id) && id > 0 ? id : null,
      step,
      view: isTournamentTab(rawView) ? rawView : null,
    };
  } catch {
    return { tournament: null, step: null, view: null };
  }
}

function persistTournamentUrl(slug: string, tournamentId: number, tab: TournamentTab) {
  try {
    const params = new URLSearchParams(window.location.search);
    params.delete('join');
    params.set('tab', 'tournaments');
    params.set('tournament', String(tournamentId));
    params.set('step', String(tabToStep(tab)));
    params.set('view', tab);
    const target = `/${slug}?${params.toString()}`;
    if (`${window.location.pathname}${window.location.search}` !== target) {
      window.history.replaceState(null, '', target);
    }
  } catch {
    // Ignore history failures.
  }
}

function clearTournamentUrlParams() {
  try {
    const params = new URLSearchParams(window.location.search);
    params.delete('tournament');
    params.delete('step');
    params.delete('view');
    const query = params.toString();
    const target = `${window.location.pathname}${query ? `?${query}` : ''}`;
    if (`${window.location.pathname}${window.location.search}` !== target) {
      window.history.replaceState(null, '', target);
    }
  } catch {
    // Ignore history failures.
  }
}

function formatDateVn(value?: string | null): string {
  if (!value) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  return match ? `${match[3]}/${match[2]}/${match[1]}` : value;
}

function getStatusMeta(status: Tournament['status'] | undefined): { label: string; className: string } {
  switch (status) {
    case 'completed':
      return { label: 'Đã kết thúc', className: 'bg-slate-700/60 text-slate-300 border-slate-600/60' };
    case 'ongoing':
      return { label: 'Đang diễn ra', className: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' };
    case 'draft':
      return { label: 'Bản nháp', className: 'bg-slate-800 text-slate-400 border-slate-700' };
    case 'scheduled':
    default:
      return { label: 'Sắp diễn ra', className: 'bg-amber-500/15 text-amber-300 border-amber-500/40' };
  }
}

function getLevelLabel(level: string): string {
  if (!level) return '';
  return level;
}

function getGenderLabel(gender: string): string {
  switch (gender) {
    case 'male':
      return 'Nam';
    case 'female':
      return 'Nữ';
    case 'mixed':
      return 'Đôi nam nữ';
    case 'other':
      return 'Khác';
    default:
      return '';
  }
}

type CategoryDraft = {
  key: string;
  id?: number;
  name: string;
  format: 'group_stage_knockout' | 'round_robin' | 'knockout';
  matchType: 'doubles' | 'singles';
  pairGender: '' | 'male' | 'female' | 'mixed' | 'other';
  level: string;
  groupCount: number;
  hasThirdPlaceMatch: boolean;
};

function categoryTypeOptions(matchType: 'doubles' | 'singles'): Array<{ value: CategoryDraft['pairGender']; label: string }> {
  if (matchType === 'singles') {
    return [
      { value: '', label: 'Chưa xác định' },
      { value: 'male', label: 'Đơn nam' },
      { value: 'female', label: 'Đơn nữ' },
      { value: 'other', label: 'Đơn khác' },
    ];
  }
  return [
    { value: '', label: 'Chưa xác định' },
    { value: 'male', label: 'Đôi nam' },
    { value: 'female', label: 'Đôi nữ' },
    { value: 'mixed', label: 'Đôi nam nữ' },
    { value: 'other', label: 'Đôi khác' },
  ];
}

function normalizeLevelText(level: string): string {
  return level.trim().replace(/^(?:hạng|hang)\s+/i, '').trim();
}

function defaultCategoryName(matchType: string, pairGender: string, level: string): string {
  const base =
    matchType === 'singles'
      ? { male: 'Đơn nam', female: 'Đơn nữ' }[pairGender] || 'Đơn'
      : { male: 'Đôi nam', female: 'Đôi nữ', mixed: 'Đôi nam nữ' }[pairGender] || 'Đôi';
  const normalizedLevel = normalizeLevelText(level);
  return normalizedLevel ? `${base} hạng ${normalizedLevel}` : base;
}

function categoryMetaLabel(category: Pick<TournamentCategory, 'format' | 'matchType' | 'pairGender' | 'level'>): string {
  const typeLabel = pairGenderLabel(category.matchType, category.pairGender);
  const normalizedLevel = normalizeLevelText(category.level || '');
  const parts = [
    category.matchType === 'singles' ? '1-1' : '2-2',
    typeLabel,
    normalizedLevel ? `Hạng ${normalizedLevel}` : '',
    category.format === 'round_robin'
      ? 'Vòng tròn'
      : category.format === 'knockout'
        ? 'Loại trực tiếp'
        : 'Chia bảng + Knockout',
  ];
  return parts.filter(Boolean).join(' · ');
}

function pairGenderLabel(matchType: string, pairGender: string): string {
  if (matchType === 'singles') {
    return { male: 'Đơn nam', female: 'Đơn nữ', other: 'Đơn khác' }[pairGender] || 'Đơn';
  }
  return { male: 'Đôi nam', female: 'Đôi nữ', mixed: 'Đôi nam nữ', other: 'Đôi khác' }[pairGender] || 'Đôi';
}

type CategoryFormState = {
  name: string;
  format: 'group_stage_knockout' | 'round_robin' | 'knockout';
  matchType: 'doubles' | 'singles';
  pairGender: '' | 'male' | 'female' | 'mixed' | 'other';
  level: string;
  groupCount: number;
  hasThirdPlaceMatch: boolean;
};

function manualScoreMaxSets(rules: LiveRules): number {
  if (rules.scoringMode === 'goals') return 1;
  return Math.max(1, Math.min(5, (rules.setsToWin || 1) * 2 - 1));
}

function manualScoreSetLabel(index: number, rules: LiveRules): string {
  if (rules.scoringMode === 'goals') return 'Hiệp';
  if (rules.scoringMode === 'games') return `Set ${index + 1}`;
  return `Ván ${index + 1}`;
}

interface ManualScoreResult {
  error?: string;
  winnerTeamId?: number;
  scoreText?: string;
  pointsDiff?: number;
}

function validateManualScoreInput(
  rows: Array<{ t1: string; t2: string }>,
  rules: LiveRules,
  team1Id: number,
  team2Id: number,
  explicitWinnerId: number | null
): ManualScoreResult {
  const sets: Array<[number, number]> = [];
  let gapSeen = false;
  for (let index = 0; index < rows.length; index += 1) {
    const raw1 = (rows[index]?.t1 ?? '').trim();
    const raw2 = (rows[index]?.t2 ?? '').trim();
    const label = manualScoreSetLabel(index, rules);
    if (raw1 === '' && raw2 === '') {
      gapSeen = true;
      continue;
    }
    if (raw1 === '' || raw2 === '') {
      return { error: `${label}: vui lòng nhập điểm cho cả hai bên hoặc để trống cả ván.` };
    }
    if (gapSeen) {
      return { error: `Vui lòng nhập ${label} theo thứ tự liên tục từ ${manualScoreSetLabel(0, rules)} (không bỏ trống ván ở giữa).` };
    }
    const a = Number(raw1);
    const b = Number(raw2);
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0) {
      return { error: `${label}: điểm phải là số nguyên không âm.` };
    }
    sets.push([a, b]);
  }
  if (sets.length === 0) {
    return { error: `Vui lòng nhập tỉ số ít nhất ${manualScoreSetLabel(0, rules)}.` };
  }
  const scoreText = sets.map(([a, b]) => `${a}-${b}`).join(', ');
  if (rules.scoringMode === 'goals') {
    if (sets.some(([a, b]) => a === b)) {
      return {
        error: rules.allowDraw
          ? `Tỉ số '${scoreText}' đang hòa. Luật giải cho phép hòa nhưng cần chọn đội thắng/thua rõ ràng để lưu kết quả.`
          : `Tỉ số '${scoreText}' không hợp lệ: luật giải không cho phép hòa.`,
      };
    }
    const derived = sets[0][0] > sets[0][1] ? team1Id : team2Id;
    if (!explicitWinnerId) return { error: 'Vui lòng chọn đội thắng.' };
    if (explicitWinnerId !== team1Id && explicitWinnerId !== team2Id) {
      return { error: 'Đội thắng phải là một trong hai đội của trận.' };
    }
    if (explicitWinnerId !== derived) {
      return { error: 'Đội thắng không khớp với tỉ số. Vui lòng chọn lại đội thắng hoặc sửa tỉ số.' };
    }
    return { winnerTeamId: derived, scoreText, pointsDiff: Math.abs(sets[0][0] - sets[0][1]) };
  }
  const target = rules.pointsToWin || 21;
  const winBy = rules.winBy || 2;
  const cap = rules.cap;
  const setsToWin = rules.setsToWin || 1;
  const unit = rules.scoreUnit || 'điểm';
  const maxSets = manualScoreMaxSets(rules);
  if (sets.length > maxSets) {
    return {
      error: `Tỉ số '${scoreText}' không hợp lệ: luật giải đấu này tối đa ${maxSets} ván (thắng ${setsToWin} ván).`,
    };
  }
  const running: [number, number] = [0, 0];
  let leaderResolved = false;
  for (let index = 0; index < sets.length; index += 1) {
    const [a, b] = sets[index];
    const label = manualScoreSetLabel(index, rules);
    const ruleReason =
      `theo luật giải cần đạt ${target} ${unit} và cách biệt ${winBy}` +
      (cap ? ` (hoặc chạm trần ${cap} ${unit} khi đang dẫn)` : '');
    if (a === b) {
      return {
        error: `${label} (${a}-${b}) trong tỉ số '${scoreText}' không hợp lệ: ${ruleReason}.`,
      };
    }
    const winner = periodWinner(a, b, rules);
    if (winner === null) {
      return {
        error: `${label} (${a}-${b}) trong tỉ số '${scoreText}' không hợp lệ: ${ruleReason}.`,
      };
    }
    running[winner - 1] += 1;
    if (running[0] >= setsToWin || running[1] >= setsToWin) {
      if (index !== sets.length - 1) {
        return {
          error: `Tỉ số '${scoreText}' không hợp lệ: trận đã kết thúc sau ${label} (tỉ số ván ${running[0]}-${running[1]}), không thể thi đấu thêm ván.`,
        };
      }
      leaderResolved = true;
      break;
    }
  }
  if (!leaderResolved || Math.max(running[0], running[1]) !== setsToWin) {
    return {
      error: `Tỉ số '${scoreText}' chưa hợp lệ để kết thúc trận: cần thắng ${setsToWin} ván (hiện ${running[0]}-${running[1]}).`,
    };
  }
  const derived = running[0] > running[1] ? team1Id : team2Id;
  if (!explicitWinnerId) return { error: 'Vui lòng chọn đội thắng.' };
  if (explicitWinnerId !== team1Id && explicitWinnerId !== team2Id) {
    return { error: 'Đội thắng phải là một trong hai đội của trận.' };
  }
  if (explicitWinnerId !== derived) {
    return { error: 'Đội thắng không khớp với tỉ số. Vui lòng chọn lại đội thắng hoặc sửa tỉ số.' };
  }
  const pointsDiff = sets.reduce((sum, [a, b]) => sum + Math.abs(a - b), 0);
  return { winnerTeamId: derived, scoreText, pointsDiff };
}

function teamMetaLabel(team: { level?: string; gender?: string }): string {
  return [getLevelLabel(team.level || ''), getGenderLabel(team.gender || '')].filter(Boolean).join(' · ');
}

interface ToastState {
  type: 'success' | 'error';
  text: string;
}

export const TournamentsView: React.FC = () => {
  const { activeClub } = useClub();
  const { isAdminOfClub, getAuthTokenForClub, getAccessTokenForClub, handleClubAccessError } = useAuth();
  const isClubAdmin = activeClub ? isAdminOfClub(activeClub.id) : false;
  const accessToken = activeClub ? getAccessTokenForClub(activeClub.id) : undefined;
  const canReadLive = Boolean(activeClub?.isPublic || accessToken);

  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [selectedTourneyId, setSelectedTourneyId] = useState<number | null>(null);
  const [activeTourneyDetail, setActiveTourneyDetail] = useState<{
    tournament: Tournament;
    groups: TournamentGroup[];
    teams: TournamentTeam[];
    matches: TournamentMatch[];
  } | null>(null);
  const [publicConfig, setPublicConfig] = useState<PublicConfig>({ maxTournamentGroups: 4, maxKnockoutTeams: 8, googleEnabled: false, googleClientId: '' });
  const [loadError, setLoadError] = useState<string | null>(null);
  const [startingTournament, setStartingTournament] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<{
    tournamentId: number;
    name: string;
    warning: boolean;
    message: string;
  } | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [members, setMembers] = useState<Member[]>([]);
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<TournamentTab>('info');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [isEditingTournament, setIsEditingTournament] = useState(false);
  const [showAddMatchModal, setShowAddMatchModal] = useState(false);
  const [showPodiumModal, setShowPodiumModal] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [scheduleMessage, setScheduleMessage] = useState<string | null>(null);
  const [savingAction, setSavingAction] = useState<SavingAction>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [createFormError, setCreateFormError] = useState<string | null>(null);
  const [teamFormError, setTeamFormError] = useState<string | null>(null);
  const [scoreFormError, setScoreFormError] = useState<string | null>(null);
  const [podiumFormError, setPodiumFormError] = useState<string | null>(null);

  // Bulk import state
  const [importText, setImportText] = useState('');
  const [importFileName, setImportFileName] = useState('');
  const [importBase64, setImportBase64] = useState<string | null>(null);
  const [importGroupCount, setImportGroupCount] = useState<number>(2);
  const [importMode, setImportMode] = useState<'auto' | 'existing'>('auto');
  const [importPreview, setImportPreview] = useState<ImportPreview | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [previewingImport, setPreviewingImport] = useState(false);
  const [savingImport, setSavingImport] = useState(false);
  const [downloadingTemplate, setDownloadingTemplate] = useState(false);

  const toastTimerRef = useRef<number | null>(null);
  const showToast = (type: ToastState['type'], text: string) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast({ type, text });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 4000);
  };

  // Add Bracket / Tournament Match Form State
  const [newMatchStage, setNewMatchStage] = useState<KnockoutMatchDraft['stage']>('semi_final');
  const [newMatchRoundName, setNewMatchRoundName] = useState('Bán Kết 1');
  const [newMatchGroupId, setNewMatchGroupId] = useState<string>('');
  const [newMatchTeam1Id, setNewMatchTeam1Id] = useState<string>('');
  const [newMatchTeam2Id, setNewMatchTeam2Id] = useState<string>('');
  const [newMatchScheduledAt, setNewMatchScheduledAt] = useState('');
  const [newMatchCourtId, setNewMatchCourtId] = useState<string>('');
  const [newMatchOrderIndex, setNewMatchOrderIndex] = useState<number>(1);
  const [matchFormError, setMatchFormError] = useState<string | null>(null);

  // Edit Match Form State
  const [editingMatch, setEditingMatch] = useState<TournamentMatch | null>(null);
  const [editMatchStage, setEditMatchStage] = useState<KnockoutMatchDraft['stage']>('group');
  const [editMatchRoundName, setEditMatchRoundName] = useState('');
  const [editMatchGroupId, setEditMatchGroupId] = useState<string>('');
  const [editMatchTeam1Id, setEditMatchTeam1Id] = useState<string>('');
  const [editMatchTeam2Id, setEditMatchTeam2Id] = useState<string>('');
  const [editMatchScheduledAt, setEditMatchScheduledAt] = useState('');
  const [editMatchCourtId, setEditMatchCourtId] = useState<string>('');
  const [editMatchLegacyTime, setEditMatchLegacyTime] = useState<string>('');
  const [editMatchError, setEditMatchError] = useState<string | null>(null);

  // New Tournament Form State
  const [newTourneyName, setNewTourneyName] = useState('');
  const [newTourneyDesc, setNewTourneyDesc] = useState('');
  const [newTourneySport, setNewTourneySport] = useState('Cầu lông');
  const [newTourneyFormat, setNewTourneyFormat] = useState<'group_stage_knockout' | 'round_robin' | 'knockout'>('group_stage_knockout');
  const [newTourneyMatchType, setNewTourneyMatchType] = useState<'doubles' | 'singles'>('doubles');
  const [newTourneyPrize, setNewTourneyPrize] = useState('');
  const [newTourneyRules, setNewTourneyRules] = useState('');
  const [newTourneyBackground, setNewTourneyBackground] = useState('');
  const [newTourneyBackgroundBusy, setNewTourneyBackgroundBusy] = useState(false);
  const [newTourneyBackgroundError, setNewTourneyBackgroundError] = useState<string | null>(null);
  const [newTourneyAutoAdvance, setNewTourneyAutoAdvance] = useState(true);
  const [newTourneyThirdPlace, setNewTourneyThirdPlace] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [newCategoryGender, setNewCategoryGender] = useState<'' | 'male' | 'female' | 'mixed' | 'other'>('');
  const [newCategoryLevel, setNewCategoryLevel] = useState('');
  const [extraCategories, setExtraCategories] = useState<CategoryDraft[]>([]);
  const [newTourneyLiveRules, setNewTourneyLiveRules] = useState<LiveRulesFormState>(() =>
    rulesToForm(defaultLiveRulesForSport('Cầu lông'))
  );
  const [newTourneyStartDate, setNewTourneyStartDate] = useState(() =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date())
  );
  const [newTourneyEndDate, setNewTourneyEndDate] = useState('');
  const [groupCount, setGroupCount] = useState<number>(2);
  const [newTourneyCourts, setNewTourneyCourts] = useState<Array<{ id?: number; name: string }>>([
    { name: 'Sân 1' },
    { name: 'Sân 2' },
  ]);

  // New Team Form State
  const [teamCategoryId, setTeamCategoryId] = useState<string>('');
  const [teamName, setTeamName] = useState('');
  const [teamGroupId, setTeamGroupId] = useState<string>('');
  const [player1Id, setPlayer1Id] = useState<string>('');
  const [player2Id, setPlayer2Id] = useState<string>('');
  const [player1GuestName, setPlayer1GuestName] = useState('');
  const [player2GuestName, setPlayer2GuestName] = useState('');
  const [teamLevel, setTeamLevel] = useState('');
  const [teamGender, setTeamGender] = useState('');
  const [teamPending, setTeamPending] = useState(false);

  // Category filter & management
  const [categoryFilter, setCategoryFilter] = useState<number | 'all' | null>(null);
  const [categoryFormOpen, setCategoryFormOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<TournamentCategory | null>(null);
  const [categoryForm, setCategoryForm] = useState<CategoryFormState>({
    name: '',
    format: 'group_stage_knockout',
    matchType: 'doubles',
    pairGender: '',
    level: '',
    groupCount: 2,
    hasThirdPlaceMatch: false,
  });
  const [categoryFormError, setCategoryFormError] = useState<string | null>(null);
  const [categorySaving, setCategorySaving] = useState(false);
  const [categoryDeleteConfirm, setCategoryDeleteConfirm] = useState<TournamentCategory | null>(null);
  const [categoryDeleteError, setCategoryDeleteError] = useState<string | null>(null);

  // Team edit / delete
  const [editingTeam, setEditingTeam] = useState<TournamentTeam | null>(null);
  const [editTeamName, setEditTeamName] = useState('');
  const [editTeamCategoryId, setEditTeamCategoryId] = useState<string>('');
  const [editTeamGroupId, setEditTeamGroupId] = useState<string>('');
  const [editTeamPlayer1Id, setEditTeamPlayer1Id] = useState<string>('');
  const [editTeamPlayer2Id, setEditTeamPlayer2Id] = useState<string>('');
  const [editTeamPlayer1GuestName, setEditTeamPlayer1GuestName] = useState('');
  const [editTeamPlayer2GuestName, setEditTeamPlayer2GuestName] = useState('');
  const [editTeamLevel, setEditTeamLevel] = useState('');
  const [editTeamGender, setEditTeamGender] = useState('');
  const [editTeamPending, setEditTeamPending] = useState(false);
  const [editTeamError, setEditTeamError] = useState<string | null>(null);
  const [teamDeleteConfirm, setTeamDeleteConfirm] = useState<{ team: TournamentTeam; message: string } | null>(null);
  const [teamDeleteError, setTeamDeleteError] = useState<string | null>(null);

  // Match score recording modal (multi-set editor)
  const [recordingMatch, setRecordingMatch] = useState<TournamentMatch | null>(null);
  const [scoreSets, setScoreSets] = useState<Array<{ t1: string; t2: string }>>([]);
  const [matchWinnerTeamId, setMatchWinnerTeamId] = useState<number | null>(null);
  const [newMatchCategoryId, setNewMatchCategoryId] = useState<string>('');
  const [editMatchCategoryId, setEditMatchCategoryId] = useState<string>('');

  // Podium Form
  const [champName, setChampName] = useState('');
  const [runnerUpName, setRunnerUpName] = useState('');
  const [thirdPlaceName, setThirdPlaceName] = useState('');

  // Realtime live scoring state for the selected tournament
  const [liveByMatchId, setLiveByMatchId] = useState<Record<number, LiveSnapshot>>({});
  const liveMapRef = useRef<Record<number, LiveSnapshot>>({});
  const [startingLiveMatchId, setStartingLiveMatchId] = useState<number | null>(null);
  const [liveActionError, setLiveActionError] = useState<{ matchId: number; message: string } | null>(null);
  const [joinedReferees, setJoinedReferees] = useState<TournamentRefereeRow[]>([]);
  const [refereeTabAccess, setRefereeTabAccess] = useState<'none' | 'checking' | 'allowed'>('none');
  const [refereeListError, setRefereeListError] = useState<string | null>(null);
  const [assigningRefereeMatchId, setAssigningRefereeMatchId] = useState<number | null>(null);
  const [refereeAssignError, setRefereeAssignError] = useState<{ matchId: number; message: string } | null>(null);
  const [savingCourtMatchId, setSavingCourtMatchId] = useState<number | null>(null);
  const liveRefreshTimerRef = useRef<number | null>(null);
  const liveEndedHandledRef = useRef<Set<number>>(new Set());
  const liveStreamSnapshotRef = useRef<number | null>(null);
  const selectedTourneyIdRef = useRef<number | null>(null);
  selectedTourneyIdRef.current = selectedTourneyId;
  const autoRefreshBlockedRef = useRef(false);
  autoRefreshBlockedRef.current = Boolean(
    showCreateModal ||
    showAddMatchModal ||
    showPodiumModal ||
    categoryFormOpen ||
    deleteConfirm ||
    categoryDeleteConfirm ||
    teamDeleteConfirm ||
    editingCategory ||
    editingTeam ||
    editingMatch ||
    recordingMatch ||
    isEditingTournament ||
    importPreview ||
    previewingImport ||
    savingImport ||
    savingAction ||
    scheduling ||
    categorySaving ||
    startingTournament ||
    startingLiveMatchId !== null ||
    savingCourtMatchId !== null ||
    assigningRefereeMatchId !== null
  );
  const autoRefreshInFlightRef = useRef(false);

  const clearLiveErrorForMatch = (matchId: number) => {
    setLiveActionError((prev) => (prev && prev.matchId === matchId ? null : prev));
  };

  const refreshTournamentList = async (clubId: number) => {
    try {
      const list = await api.getTournaments(clubId, accessToken);
      setTournaments(list);
    } catch (err: any) {
      if (err?.status === 401 || err?.status === 403) {
        handleClubAccessError(clubId, err);
      }
    }
  };

  const applyLiveMap = (next: Record<number, LiveSnapshot>) => {
    liveMapRef.current = next;
    setLiveByMatchId(next);
  };

  const loadJoinedReferees = async (tourneyId: number) => {
    if (!activeClub || !isClubAdmin) {
      setJoinedReferees([]);
      setRefereeListError(null);
      return;
    }
    const adminToken = getAuthTokenForClub(activeClub.id);
    if (!adminToken) {
      setJoinedReferees([]);
      return;
    }
    try {
      const res = await api.listTournamentReferees(tourneyId, adminToken);
      setJoinedReferees((res?.referees || []).filter((row) => row.active));
      setRefereeListError(null);
    } catch (err: any) {
      console.error('[referee-assign] Không tải được danh sách trọng tài của giải:', {
        tournamentId: tourneyId,
        status: err?.status,
        error: err,
      });
      setJoinedReferees([]);
      if (err?.status === 401 || err?.status === 403) {
        handleClubAccessError(activeClub.id, err);
      } else {
        setRefereeListError(
          getApiErrorMessage(err, 'Không thể tải danh sách trọng tài của giải.')
        );
      }
    }
  };

  useEffect(() => {
    setJoinedReferees([]);
    setRefereeListError(null);
    setAssigningRefereeMatchId(null);
    setRefereeAssignError(null);
    if (!selectedTourneyId || !isClubAdmin) return;
    void loadJoinedReferees(selectedTourneyId);
  }, [selectedTourneyId, isClubAdmin, activeClub?.id, activeTab]);

  useEffect(() => {
    if (isClubAdmin || !selectedTourneyId || !activeClub) {
      setRefereeTabAccess('none');
      return;
    }
    const session = getRefereeSession();
    if (!session) {
      setRefereeTabAccess('none');
      return;
    }
    let cancelled = false;
    setRefereeTabAccess('checking');
    api
      .refereeTournament(session, selectedTourneyId)
      .then((workspace) => {
        if (cancelled) return;
        setRefereeTabAccess(
          workspace?.tournament?.clubId === activeClub.id ? 'allowed' : 'none'
        );
      })
      .catch(() => {
        if (!cancelled) setRefereeTabAccess('none');
      });
    return () => {
      cancelled = true;
    };
  }, [selectedTourneyId, activeClub?.id, isClubAdmin]);

  useEffect(() => {
    if (refereeTabAccess === 'checking') return;
    if (activeTab !== 'courts' || isClubAdmin || refereeTabAccess === 'allowed') return;
    if (!activeTourneyDetail) return;
    setActiveTab(defaultTabForTournament(activeTourneyDetail.tournament.status, false));
  }, [activeTab, isClubAdmin, refereeTabAccess, activeTourneyDetail]);

  const handleAssignMatchReferee = async (
    match: TournamentMatch,
    refereeId: number | null
  ) => {
    if (!activeClub || !isClubAdmin || !selectedTourneyId) return;
    const adminToken = getAuthTokenForClub(activeClub.id);
    if (!adminToken) {
      setRefereeAssignError({
        matchId: match.id,
        message: 'Chỉ Admin CLB mới được phân công trọng tài.',
      });
      return;
    }
    setAssigningRefereeMatchId(match.id);
    setRefereeAssignError(null);
    try {
      const res = await api.assignMatchReferee(
        selectedTourneyId,
        match.id,
        refereeId,
        adminToken
      );
      setActiveTourneyDetail((prev) => {
        if (!prev || prev.tournament.id !== selectedTourneyId) return prev;
        return {
          ...prev,
          matches: prev.matches.map((row) =>
            row.id === match.id
              ? {
                  ...row,
                  assignedRefereeId: res.refereeId,
                  assignedRefereeName: res.refereeName,
                }
              : row
          ),
        };
      });
    } catch (err: any) {
      console.error('[referee-assign] Không phân công được trọng tài cho trận:', {
        tournamentId: selectedTourneyId,
        matchId: match.id,
        refereeId,
        status: err?.status,
        error: err,
      });
      if (err?.status === 401 || err?.status === 403) {
        handleClubAccessError(activeClub.id, err);
      } else {
        setRefereeAssignError({
          matchId: match.id,
          message: getApiErrorMessage(err, 'Không thể phân công trọng tài cho trận này.'),
        });
      }
    } finally {
      setAssigningRefereeMatchId(null);
    }
  };

  const scheduleTournamentLiveRefresh = (tourneyId: number, clubId: number) => {
    if (liveRefreshTimerRef.current !== null) {
      window.clearTimeout(liveRefreshTimerRef.current);
    }
    liveRefreshTimerRef.current = window.setTimeout(() => {
      liveRefreshTimerRef.current = null;
      void refreshTournamentState(tourneyId, clubId);
    }, 250);
  };

  const noteLiveSessionEnded = (liveId: number, tourneyId: number | null) => {
    if (!tourneyId || liveEndedHandledRef.current.has(liveId)) return;
    liveEndedHandledRef.current.add(liveId);
    if (!activeClub) return;
    if (selectedTourneyIdRef.current && selectedTourneyIdRef.current !== tourneyId) return;
    scheduleTournamentLiveRefresh(tourneyId, activeClub.id);
  };

  const syncTournamentLiveSnapshot = (snap: LiveSnapshot | null | undefined) => {
    if (!snap || snap.kind !== 'tournament' || !snap.tournamentMatchId) return;
    if (snap.tournamentId && selectedTourneyIdRef.current && snap.tournamentId !== selectedTourneyIdRef.current) return;
    const matchId = snap.tournamentMatchId;
    const current = liveMapRef.current;
    if (snap.status === 'live') {
      const existing = current[matchId];
      if (existing && existing.id === snap.id && snap.seq < existing.seq) return;
      applyLiveMap({ ...current, [matchId]: snap });
      clearLiveErrorForMatch(matchId);
      return;
    }
    if (matchId in current) {
      const next = { ...current };
      delete next[matchId];
      applyLiveMap(next);
    }
    noteLiveSessionEnded(snap.id, snap.tournamentId);
  };

  const applyTournamentLiveList = (items: LiveSnapshot[] | null | undefined) => {
    const next: Record<number, LiveSnapshot> = {};
    (items || []).forEach((item) => {
      if (item && item.kind === 'tournament' && item.tournamentMatchId && item.status === 'live') {
        if (item.tournamentId && selectedTourneyIdRef.current && item.tournamentId !== selectedTourneyIdRef.current) {
          return;
        }
        next[item.tournamentMatchId] = item;
      }
    });
    const previousById = new Map(
      Object.values(liveMapRef.current).map((item) => [item.id, item] as const)
    );
    const nextIds = new Set(Object.values(next).map((item) => item.id));
    applyLiveMap(next);
    setLiveActionError((prev) => (prev && next[prev.matchId] ? null : prev));
    previousById.forEach((old, oldId) => {
      if (!nextIds.has(oldId)) {
        noteLiveSessionEnded(oldId, old.tournamentId);
      }
    });
  };

  const handleStartTournamentLive = async (match: TournamentMatch) => {
    if (!activeClub || !isClubAdmin || !selectedTourneyId) return;
    const adminToken = getAuthTokenForClub(activeClub.id);
    if (!adminToken) {
      setLiveActionError({
        matchId: match.id,
        message: 'Chỉ Admin CLB mới được bắt đầu nhập tỉ số trực tiếp.',
      });
      return;
    }
    if (!match.team1Id || !match.team2Id) {
      setLiveActionError({
        matchId: match.id,
        message: 'Trận đấu chưa đủ hai đội để bắt đầu nhập tỉ số trực tiếp.',
      });
      return;
    }
    setStartingLiveMatchId(match.id);
    setLiveActionError(null);
    try {
      const res = await api.createLive(
        activeClub.id,
        {
          kind: 'tournament',
          tournamentMatchId: match.id,
          publicView: true,
        },
        { token: adminToken }
      );
      liveEndedHandledRef.current.delete(res.live.id);
      syncTournamentLiveSnapshot(res.live);
      const targetPath = `/referee/admin/${activeClub.id}/${res.live.id}`;
      window.history.pushState({}, '', targetPath);
      window.dispatchEvent(new Event('varena:pathchange'));
    } catch (err: any) {
      console.error('[live] Không bắt đầu được trận trực tiếp:', {
        method: 'POST',
        url: `/api/clubs/${activeClub.id}/live`,
        clubId: activeClub.id,
        tournamentId: selectedTourneyId,
        tournamentMatchId: match.id,
        status: err?.status,
        error: err,
      });
      if (err?.status === 401 || err?.status === 403) {
        handleClubAccessError(activeClub.id, err);
      } else {
        setLiveActionError({
          matchId: match.id,
          message: getApiErrorMessage(
            err,
            'Không bắt đầu được trận trực tiếp, vui lòng thử lại.'
          ),
        });
      }
    } finally {
      setStartingLiveMatchId(null);
    }
  };

  const tournamentStatus = activeTourneyDetail?.tournament.status || 'scheduled';
  const isTournamentStarted = tournamentStatus === 'ongoing' || tournamentStatus === 'completed';
  const isTournamentScheduled = tournamentStatus === 'scheduled' || tournamentStatus === 'draft';
  const isTournamentCompleted = tournamentStatus === 'completed';
  const todayVn = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
  const tourneyStartIso =
    /^(\d{4}-\d{2}-\d{2})/.exec((activeTourneyDetail?.tournament.startDate || '').trim())?.[1] || '';
  const isTourneyStartInFuture = Boolean(tourneyStartIso && tourneyStartIso > todayVn);
  const tournamentCategories: TournamentCategory[] = activeTourneyDetail?.tournament.categories || [];
  const categoriesKey = tournamentCategories.map((c) => c.id).join(',');
  const firstCategoryId = tournamentCategories[0]?.id ?? null;
  const activeCategory =
    typeof categoryFilter === 'number'
      ? tournamentCategories.find((c) => c.id === categoryFilter) || null
      : null;
  const categoryFilterAll = categoryFilter === 'all' || tournamentCategories.length <= 1;
  const matchesCategory = (cid: number | null | undefined) => {
    if (categoryFilterAll || !activeCategory) return true;
    if (cid == null) return activeCategory.id === firstCategoryId;
    return cid === activeCategory.id;
  };
  const categoryNameById = new Map<number, string>(
    tournamentCategories.map((c) => [c.id, c.name])
  );
  const categoryNameFor = (cid?: number | null) =>
    categoryNameById.get(cid ?? firstCategoryId ?? -1) || tournamentCategories[0]?.name || '';
  const scopedGroups = activeTourneyDetail
    ? activeTourneyDetail.groups.filter((g) => matchesCategory(g.categoryId))
    : [];
  const scopedTeams = activeTourneyDetail
    ? activeTourneyDetail.teams.filter((t) => matchesCategory(t.categoryId))
    : [];
  const scopedMatches = activeTourneyDetail
    ? activeTourneyDetail.matches.filter((m) => matchesCategory(m.categoryId))
    : [];
  const teamFormCategory =
    tournamentCategories.find((c) => String(c.id) === teamCategoryId) || activeCategory || tournamentCategories[0] || null;
  const teamFormMatchesDoubles = (teamFormCategory?.matchType || 'doubles') === 'doubles';
  const teamFormGroups = activeTourneyDetail
    ? activeTourneyDetail.groups.filter(
        (g) => !teamFormCategory || g.categoryId === teamFormCategory.id || (g.categoryId == null && tournamentCategories.length <= 1)
      )
    : [];
  const recordingCategory =
    recordingMatch != null
      ? tournamentCategories.find((c) => c.id === recordingMatch.categoryId) ||
        (recordingMatch.categoryId == null ? tournamentCategories[0] || null : null)
      : null;
  const rulesForMatch = (match: TournamentMatch | null): LiveRules => {
    const cat = match
      ? tournamentCategories.find((c) => c.id === match.categoryId) ||
        (match.categoryId == null ? tournamentCategories[0] || null : null)
      : null;
    return normalizeLiveRules(
      (cat?.liveRules as Record<string, unknown> | null | undefined) ||
        (activeTourneyDetail?.tournament.liveRules as Record<string, unknown> | null | undefined) ||
        null,
      activeTourneyDetail?.tournament.sport
    );
  };
  const recordingRules = rulesForMatch(recordingMatch);
  const recordingMaxSets = manualScoreMaxSets(recordingRules);

  useEffect(() => {
    setCategoryFilter((prev) => {
      if (tournamentCategories.length === 0) return 'all';
      if (prev === 'all') return prev;
      if (typeof prev === 'number' && tournamentCategories.some((c) => c.id === prev)) return prev;
      return tournamentCategories[0].id;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTourneyDetail?.tournament.id, categoriesKey]);

  useEffect(() => {
    if (tournamentCategories.length === 0) {
      setTeamCategoryId('');
      return;
    }
    setTeamCategoryId((prev) => {
      if (typeof categoryFilter === 'number' && tournamentCategories.some((c) => c.id === categoryFilter)) {
        return String(categoryFilter);
      }
      if (prev && tournamentCategories.some((c) => String(c.id) === prev)) return prev;
      return String(tournamentCategories[0].id);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTourneyDetail?.tournament.id, categoriesKey, categoryFilter]);

  const startTournamentBlockedReason = isTourneyStartInFuture
    ? `Giải đấu chưa đến ngày bắt đầu (${formatDateVn(tourneyStartIso)}). Bạn vẫn có thể xếp trận vào sân, phân công trọng tài và đặt giờ dự kiến.`
    : null;

  useEffect(() => {
    api
      .getPublicConfig()
      .then((cfg) => {
        setPublicConfig(cfg);
        setGroupCount((current) => Math.min(Math.max(1, current), Math.max(1, cfg.maxTournamentGroups)));
        setImportGroupCount((current) => Math.min(Math.max(1, current), Math.max(1, cfg.maxTournamentGroups)));
      })
      .catch(() => {
        // Fall back to server default limits when config cannot be loaded.
      });
  }, []);

  useEffect(() => {
    if (!activeClub) return;
    loadTournaments(activeClub.id);
    setLoadError(null);
    if (!accessToken) {
      setMembers([]);
      return;
    }
    api
      .getMembers(activeClub.id, accessToken)
      .then(setMembers)
      .catch((err: any) => {
        if (err?.status === 401 || err?.status === 403) {
          handleClubAccessError(activeClub.id, err);
        }
      });
  }, [activeClub?.id, accessToken]);

  useEffect(() => {
    if (!activeClub || !selectedTourneyId || loading) return;
    if (activeTourneyDetail?.tournament.id !== selectedTourneyId) return;
    persistTournamentUrl(activeClub.slug, selectedTourneyId, activeTab);
  }, [
    activeClub?.id,
    activeClub?.slug,
    selectedTourneyId,
    activeTab,
    loading,
    activeTourneyDetail?.tournament.id,
  ]);

  useEffect(() => {
    liveEndedHandledRef.current = new Set();
    liveStreamSnapshotRef.current = null;
    setLiveActionError(null);
    liveMapRef.current = {};
    setLiveByMatchId({});
    if (!activeClub || !selectedTourneyId || !canReadLive) return;
    let cancelled = false;
    api
      .getTournamentLive(selectedTourneyId, accessToken)
      .then((res) => {
        if (cancelled) return;
        applyTournamentLiveList(res?.liveMatches || []);
      })
      .catch((err: any) => {
        if (cancelled) return;
        if ((err?.status === 401 || err?.status === 403) && accessToken) {
          handleClubAccessError(activeClub.id, err);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeClub?.id, activeClub?.isPublic, selectedTourneyId, accessToken]);

  useEffect(() => {
    if (!activeClub || !selectedTourneyId || !canReadLive) return;
    const tourneyId = selectedTourneyId;
    const clubId = activeClub.id;
    const syncLiveList = () => {
      if (document.visibilityState === 'hidden') return;
      api
        .getTournamentLive(tourneyId, accessToken)
        .then((res) => {
          if (selectedTourneyIdRef.current !== tourneyId) return;
          applyTournamentLiveList(res?.liveMatches || []);
        })
        .catch((err: any) => {
          if ((err?.status === 401 || err?.status === 403) && accessToken) {
            handleClubAccessError(clubId, err);
          }
        });
    };
    const timer = window.setInterval(syncLiveList, 10000);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') syncLiveList();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [activeClub?.id, activeClub?.isPublic, selectedTourneyId, accessToken]);

  const liveStream = useLiveStream({
    url: activeClub ? `/api/clubs/${activeClub.id}/live/stream` : null,
    headers: getAuthHeaders(accessToken),
    enabled: Boolean(activeClub && selectedTourneyId && canReadLive),
    stopOnEvents: ['expired', 'access_revoked'],
    onEvent: (event, data) => {
      if (event === 'snapshot') {
        applyTournamentLiveList(data?.liveMatches || []);
        const currentId = selectedTourneyIdRef.current;
        if (currentId && activeClub) {
          if (liveStreamSnapshotRef.current === currentId) {
            scheduleTournamentLiveRefresh(currentId, activeClub.id);
          } else {
            liveStreamSnapshotRef.current = currentId;
          }
        }
        return;
      }
      if (event === 'live_update') {
        syncTournamentLiveSnapshot(data as LiveSnapshot);
        return;
      }
      if (event === 'tournament_changed') {
        const clubId = activeClub?.id;
        if (!clubId) return;
        const changedId = Number(data?.tournamentId) || null;
        const action = String(data?.action || '');
        if (changedId && changedId === selectedTourneyIdRef.current) {
          if (action === 'deleted') {
            void loadTournaments(clubId);
          } else {
            scheduleTournamentLiveRefresh(changedId, clubId);
          }
        } else {
          void refreshTournamentList(clubId);
        }
      }
    },
  });

  useEffect(() => {
    if (!liveStream.fatal || !activeClub) return;
    if (liveStream.fatal.status === 401 || liveStream.fatal.status === 403) {
      if (accessToken) handleClubAccessError(activeClub.id, liveStream.fatal);
    }
  }, [liveStream.fatal, activeClub?.id, activeClub?.isPublic, accessToken]);

  useEffect(() => () => {
    if (liveRefreshTimerRef.current !== null) {
      window.clearTimeout(liveRefreshTimerRef.current);
      liveRefreshTimerRef.current = null;
    }
  }, []);

  const loadDetail = async (tourneyId: number) => {
    try {
      const detail = await api.getTournamentDetail(tourneyId, accessToken);
      setActiveTourneyDetail(detail);
      setLoadError(null);
      setChampName(detail.tournament.championTeam || '');
      setRunnerUpName(detail.tournament.runnerUpTeam || '');
      setThirdPlaceName(detail.tournament.thirdPlaceTeam || '');
    } catch (err: any) {
      if (err?.status === 401 || err?.status === 403) {
        if (activeClub) handleClubAccessError(activeClub.id, err);
      } else {
        setLoadError(getApiErrorMessage(err, 'Không thể tải chi tiết giải đấu, vui lòng thử lại.'));
      }
    }
  };

  const refreshTournamentState = async (tourneyId: number, clubId: number) => {
    try {
      const [detail, list] = await Promise.all([
        api.getTournamentDetail(tourneyId, accessToken),
        api.getTournaments(clubId, accessToken),
      ]);
      setActiveTourneyDetail(detail);
      setTournaments(list);
      setLoadError(null);
      setChampName(detail.tournament.championTeam || '');
      setRunnerUpName(detail.tournament.runnerUpTeam || '');
      setThirdPlaceName(detail.tournament.thirdPlaceTeam || '');
      if (detail.tournament.status === 'ongoing' || detail.tournament.status === 'completed') {
        setStoredFocusTournamentId(clubId, tourneyId);
      }
      if (isClubAdmin) {
        void loadJoinedReferees(tourneyId);
      }
    } catch (err: any) {
      if (err?.status === 401 || err?.status === 403) {
        handleClubAccessError(clubId, err);
      } else {
        setLoadError(getApiErrorMessage(err, 'Không thể tải chi tiết giải đấu, vui lòng thử lại.'));
      }
    }
  };

  useEffect(() => {
    if (!activeClub || !selectedTourneyId) return;
    const tourneyId = selectedTourneyId;
    const clubId = activeClub.id;
    let cancelled = false;
    const refreshQuietly = async () => {
      if (document.visibilityState === 'hidden') return;
      if (autoRefreshBlockedRef.current || autoRefreshInFlightRef.current) return;
      if (selectedTourneyIdRef.current !== tourneyId) return;
      autoRefreshInFlightRef.current = true;
      try {
        const [detail, list] = await Promise.all([
          api.getTournamentDetail(tourneyId, accessToken),
          api.getTournaments(clubId, accessToken),
        ]);
        if (cancelled || selectedTourneyIdRef.current !== tourneyId) return;
        setActiveTourneyDetail(detail);
        setTournaments(list);
      } catch (err: any) {
        if (err?.status === 401 || err?.status === 403) {
          handleClubAccessError(clubId, err);
        }
      } finally {
        autoRefreshInFlightRef.current = false;
      }
    };
    const timer = window.setInterval(() => {
      void refreshQuietly();
    }, 10000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refreshQuietly();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [activeClub?.id, activeClub?.isPublic, selectedTourneyId, accessToken]);

  const loadTournaments = async (clubId: number, options?: { preferTournamentId?: number | null }) => {
    try {
      setLoading(true);
      setLoadError(null);
      const list = await api.getTournaments(clubId, accessToken);
      setTournaments(list);
      if (list.length > 0) {
        const urlParams = readUrlTournamentParams();
        const storedFocusId = getStoredFocusTournamentId(clubId);
        const findInList = (id: number | null) => (id ? list.find((t) => t.id === id) || null : null);
        const preferred = findInList(options?.preferTournamentId ?? null);
        const urlMatch = findInList(urlParams.tournament);
        const storedMatch = findInList(storedFocusId);
        const activeStarted = list.find((t) => t.status === 'ongoing' || t.status === 'completed') || null;
        const chosen = preferred || urlMatch || storedMatch || activeStarted || list[0];
        const urlTab =
          urlMatch && urlMatch.id === chosen.id
            ? urlParams.view || (urlParams.step ? stepToTab(urlParams.step) : null)
            : null;
        const nextTab: TournamentTab = urlTab || defaultTabForTournament(chosen.status, isClubAdmin);
        setSelectedTourneyId(chosen.id);
        setActiveTab(nextTab);
        setStoredFocusTournamentId(clubId, chosen.id);
        await loadDetail(chosen.id);
        if (activeClub?.slug) {
          persistTournamentUrl(activeClub.slug, chosen.id, nextTab);
        }
      } else {
        setSelectedTourneyId(null);
        setActiveTourneyDetail(null);
        setActiveTab('info');
        setStoredFocusTournamentId(clubId, null);
        clearTournamentUrlParams();
        if (isClubAdmin) {
          setShowCreateModal(true);
        }
      }
    } catch (err: any) {
      if (err?.status === 401 || err?.status === 403) {
        handleClubAccessError(clubId, err);
      }
      setLoadError(getApiErrorMessage(err, 'Không thể tải danh sách giải đấu, vui lòng thử lại.'));
    } finally {
      setLoading(false);
    }
  };

  const handleTournamentBackgroundChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;
    setNewTourneyBackgroundError(null);
    setNewTourneyBackgroundBusy(true);
    try {
      const compressed = await compressTournamentBackground(file);
      setNewTourneyBackground(compressed);
      setCreateFormError(null);
    } catch (err: any) {
      setNewTourneyBackgroundError(
        err?.message || 'Không thể xử lý ảnh nền. Vui lòng chọn ảnh khác.'
      );
    } finally {
      setNewTourneyBackgroundBusy(false);
      input.value = '';
    }
  };

  const handleCreateTournament = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeClub || savingAction) return;
    if (!isClubAdmin) {
      setCreateFormError('Chỉ Admin CLB mới có quyền tạo giải đấu. Vui lòng đăng nhập Admin.');
      return;
    }
    if (!newTourneyName.trim()) {
      setCreateFormError('Vui lòng nhập tên giải đấu.');
      return;
    }
    if (newTourneyFormat !== 'knockout' && groupCount > publicConfig.maxTournamentGroups) {
      setCreateFormError(`Số bảng tối đa hiện tại là ${publicConfig.maxTournamentGroups} bảng.`);
      return;
    }
    for (const extra of extraCategories) {
      if (extra.format !== 'knockout' && extra.groupCount > publicConfig.maxTournamentGroups) {
        setCreateFormError(
          `Hạng mục "${extra.name.trim() || 'chưa đặt tên'}" có số bảng vượt quá tối đa ${publicConfig.maxTournamentGroups} bảng.`
        );
        return;
      }
    }
    const liveRulesError = validateRulesForm(newTourneyLiveRules);
    if (liveRulesError) {
      setCreateFormError(`Luật tính điểm trực tiếp: ${liveRulesError}`);
      return;
    }
    const courtsError = validateCourtRows(newTourneyCourts);
    if (courtsError) {
      setCreateFormError(courtsError);
      return;
    }

    setSavingAction('create');
    setCreateFormError(null);
    try {
      const created = await api.createTournament(activeClub.id, {
        name: newTourneyName.trim(),
        description: newTourneyDesc,
        sport: newTourneySport,
        format: newTourneyFormat,
        matchType: newTourneyMatchType,
        prizePool: newTourneyPrize,
        rulesNote: newTourneyRules,
        backgroundUrl: newTourneyBackground || null,
        startDate: newTourneyStartDate,
        endDate: newTourneyEndDate,
        groupCount,
        autoAdvanceKnockout: newTourneyAutoAdvance,
        hasThirdPlaceMatch: newTourneyThirdPlace,
        liveRules: formToApiRules(newTourneyLiveRules, newTourneySport),
        courts: newTourneyCourts.map((court) => ({ name: court.name.trim() })),
        categories: [
          {
            ...(newCategoryName.trim() ? { name: newCategoryName.trim() } : {}),
            format: newTourneyFormat,
            matchType: newTourneyMatchType,
            pairGender: newCategoryGender,
            level: newCategoryLevel,
            groupCount: newTourneyFormat === 'knockout' ? 1 : groupCount,
            hasThirdPlaceMatch: newTourneyThirdPlace,
            autoAdvanceKnockout: newTourneyAutoAdvance,
          },
          ...extraCategories.map((extra) => ({
            ...(extra.name.trim() ? { name: extra.name.trim() } : {}),
            format: extra.format,
            matchType: extra.matchType,
            pairGender: extra.pairGender,
            level: extra.level,
            groupCount: extra.format === 'knockout' ? 1 : extra.groupCount,
            hasThirdPlaceMatch: extra.hasThirdPlaceMatch,
            autoAdvanceKnockout: newTourneyAutoAdvance,
          })),
        ],
      }, getAuthTokenForClub(activeClub.id));

      setShowCreateModal(false);
      setIsEditingTournament(false);
      setNewTourneyName('');
      setNewTourneyDesc('');
      setNewTourneyPrize('');
      setNewTourneyRules('');
      setNewTourneyBackground('');
      setNewTourneyBackgroundError(null);
      setNewTourneyAutoAdvance(true);
      setNewTourneyThirdPlace(false);
      setNewCategoryName('');
      setNewCategoryGender('');
      setNewCategoryLevel('');
      setExtraCategories([]);
      setNewTourneyLiveRules(rulesToForm(defaultLiveRulesForSport('Cầu lông')));
      setNewTourneyCourts([{ name: 'Sân 1' }, { name: 'Sân 2' }]);
      setScheduleMessage(null);
      await loadTournaments(activeClub.id, { preferTournamentId: created.id });
      setStoredFocusTournamentId(activeClub.id, created.id);
      setActiveTab('teams');
      showToast('success', 'Đã tạo giải đấu. Tiếp tục thêm đội ở tab Đội & Bảng.');
    } catch (err: any) {
      console.error('Failed to create tournament:', err);
      setCreateFormError(err.message || 'Không thể tạo giải đấu.');
    } finally {
      setSavingAction(null);
    }
  };

  const openCreateTournamentForm = () => {
    setNewTourneyName('');
    setNewTourneyDesc('');
    setNewTourneySport('Cầu lông');
    setNewTourneyFormat('group_stage_knockout');
    setNewTourneyMatchType('doubles');
    setNewTourneyPrize('');
    setNewTourneyRules('');
    setNewTourneyBackground('');
    setNewTourneyBackgroundBusy(false);
    setNewTourneyBackgroundError(null);
    setNewTourneyAutoAdvance(true);
    setNewTourneyThirdPlace(false);
    setNewCategoryName('');
    setNewCategoryGender('');
    setNewCategoryLevel('');
    setExtraCategories([]);
    setNewTourneyLiveRules(rulesToForm(defaultLiveRulesForSport('Cầu lông')));
    setNewTourneyStartDate(
      new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date())
    );
    setNewTourneyEndDate('');
    setGroupCount(2);
    setNewTourneyCourts([{ name: 'Sân 1' }, { name: 'Sân 2' }]);
    setCreateFormError(null);
    setShowCreateModal(true);
    setIsEditingTournament(false);
    setActiveTab('info');
    setScheduleMessage(null);
  };

  const openEditTournament = () => {
    const t = activeTourneyDetail?.tournament;
    if (!t) return;
    const categories = t.categories || [];
    const primary = categories[0] || null;
    const groups = activeTourneyDetail?.groups || [];
    const primaryGroupCount = primary
      ? groups.filter((g) => g.categoryId === primary.id || (g.categoryId == null && categories.length <= 1)).length
      : groups.length;
    setNewTourneyName(t.name || '');
    setNewTourneyDesc(t.description || '');
    setNewTourneySport(t.sport || 'Cầu lông');
    setNewTourneyFormat(primary?.format || t.format || 'group_stage_knockout');
    setNewTourneyMatchType(primary?.matchType || t.matchType || 'doubles');
    setNewTourneyPrize(t.prizePool || '');
    setNewTourneyRules(t.rulesNote || '');
    setNewTourneyBackground(t.backgroundUrl || '');
    setNewTourneyBackgroundBusy(false);
    setNewTourneyBackgroundError(null);
    setNewTourneyAutoAdvance(primary?.autoAdvanceKnockout ?? t.autoAdvanceKnockout ?? true);
    setNewTourneyThirdPlace(primary?.hasThirdPlaceMatch ?? t.hasThirdPlaceMatch ?? false);
    setNewCategoryName(categories.length > 1 && primary ? primary.name || '' : '');
    setNewCategoryGender((primary?.pairGender || '') as '' | 'male' | 'female' | 'mixed' | 'other');
    setNewCategoryLevel(primary?.level || '');
    setExtraCategories(
      categories.slice(1).map((cat) => ({
        key: `cat-${cat.id}`,
        id: cat.id,
        name: cat.name || '',
        format: cat.format || 'group_stage_knockout',
        matchType: cat.matchType || 'doubles',
        pairGender: (cat.pairGender || '') as CategoryDraft['pairGender'],
        level: cat.level || '',
        groupCount: Math.max(1, groups.filter((g) => g.categoryId === cat.id).length || 1),
        hasThirdPlaceMatch: Boolean(cat.hasThirdPlaceMatch),
      }))
    );
    setNewTourneyLiveRules(
      rulesToForm(primary?.liveRules || t.liveRules || defaultLiveRulesForSport(t.sport || 'Cầu lông'))
    );
    setNewTourneyStartDate(t.startDate || '');
    setNewTourneyEndDate(t.endDate || '');
    setGroupCount(Math.max(1, primaryGroupCount || 2));
    setNewTourneyCourts((t.courts || []).map((court) => ({ id: court.id, name: court.name })));
    setCreateFormError(null);
    setShowCreateModal(false);
    setIsEditingTournament(true);
    setActiveTab('info');
    setScheduleMessage(null);
    setStartError(null);
  };

  const handleUpdateTournament = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTourneyId || !activeClub || savingAction) return;
    if (!isClubAdmin) {
      setCreateFormError('Chỉ Admin CLB mới có quyền chỉnh sửa giải đấu. Vui lòng đăng nhập Admin.');
      return;
    }
    if (!newTourneyName.trim()) {
      setCreateFormError('Vui lòng nhập tên giải đấu.');
      return;
    }
    const token = getAuthTokenForClub(activeClub.id);
    if (isTournamentCompleted) {
      setSavingAction('edit');
      setCreateFormError(null);
      try {
        await api.updateTournament(selectedTourneyId, {
          name: newTourneyName.trim(),
          description: newTourneyDesc,
          rulesNote: newTourneyRules,
          prizePool: newTourneyPrize,
          backgroundUrl: newTourneyBackground || null,
        }, token);
        setIsEditingTournament(false);
        await refreshTournamentState(selectedTourneyId, activeClub.id);
        showToast('success', 'Đã cập nhật thông tin giải đấu.');
      } catch (err: any) {
        console.error('Failed to update completed tournament info:', err);
        setCreateFormError(err.message || 'Không thể cập nhật thông tin giải đấu.');
      } finally {
        setSavingAction(null);
      }
      return;
    }
    if (newTourneyFormat !== 'knockout' && groupCount > publicConfig.maxTournamentGroups) {
      setCreateFormError(`Số bảng tối đa hiện tại là ${publicConfig.maxTournamentGroups} bảng.`);
      return;
    }
    for (const extra of extraCategories) {
      if (extra.format !== 'knockout' && extra.groupCount > publicConfig.maxTournamentGroups) {
        setCreateFormError(
          `Hạng mục "${extra.name || 'chưa đặt tên'}": số bảng tối đa hiện tại là ${publicConfig.maxTournamentGroups} bảng.`
        );
        return;
      }
    }
    if (newCategoryGender === 'mixed' && newTourneyMatchType === 'singles') {
      setCreateFormError('Thể thức 1-1 không thể là Đôi nam nữ. Vui lòng chọn 2-2 cho hạng mục Đôi nam nữ.');
      return;
    }
    const liveRulesError = validateRulesForm(newTourneyLiveRules);
    if (liveRulesError) {
      setCreateFormError(`Luật tính điểm trực tiếp: ${liveRulesError}`);
      return;
    }
    const courtsError = validateCourtRows(newTourneyCourts);
    if (courtsError) {
      setCreateFormError(courtsError);
      return;
    }

    setSavingAction('edit');
    setCreateFormError(null);
    try {
      const defaultCategory = (activeTourneyDetail?.tournament.categories || [])[0] || null;
      if (defaultCategory) {
        const defaultGroups = (activeTourneyDetail?.groups || []).filter(
          (g) => g.categoryId === defaultCategory.id || (g.categoryId == null && (activeTourneyDetail?.tournament.categories || []).length <= 1)
        );
        await api.updateTournamentCategory(selectedTourneyId, defaultCategory.id, {
          ...(newCategoryName.trim() ? { name: newCategoryName.trim() } : {}),
          format: newTourneyFormat,
          matchType: newTourneyMatchType,
          pairGender: newCategoryGender,
          level: newCategoryLevel.trim(),
          groupCount:
            newTourneyFormat === 'knockout'
              ? Math.max(1, defaultGroups.length || 1)
              : groupCount,
          autoAdvanceKnockout: newTourneyAutoAdvance,
          hasThirdPlaceMatch: newTourneyThirdPlace,
          liveRules: formToApiRules(newTourneyLiveRules, newTourneySport),
        }, token);
      }
      await api.updateTournament(selectedTourneyId, {
        name: newTourneyName.trim(),
        description: newTourneyDesc,
        sport: newTourneySport,
        format: newTourneyFormat,
        matchType: newTourneyMatchType,
        prizePool: newTourneyPrize,
        rulesNote: newTourneyRules,
        backgroundUrl: newTourneyBackground || null,
        startDate: newTourneyStartDate,
        endDate: newTourneyEndDate,
        autoAdvanceKnockout: newTourneyAutoAdvance,
        hasThirdPlaceMatch: newTourneyThirdPlace,
        liveRules: formToApiRules(newTourneyLiveRules, newTourneySport),
        courts: newTourneyCourts.map((court) => ({
          ...(court.id ? { id: court.id } : {}),
          name: court.name.trim(),
        })),
      }, token);
      for (const extra of extraCategories) {
        const extraPayload = {
          ...(extra.name.trim() ? { name: extra.name.trim() } : {}),
          format: extra.format,
          matchType: extra.matchType,
          pairGender: extra.pairGender,
          level: extra.level.trim(),
          groupCount: extra.format === 'knockout' ? 1 : extra.groupCount,
          autoAdvanceKnockout: newTourneyAutoAdvance,
          hasThirdPlaceMatch: extra.hasThirdPlaceMatch,
          liveRules: formToApiRules(newTourneyLiveRules, newTourneySport),
        };
        if (extra.id) {
          await api.updateTournamentCategory(selectedTourneyId, extra.id, extraPayload, token);
        } else {
          await api.createTournamentCategory(selectedTourneyId, extraPayload, token);
        }
      }

      setIsEditingTournament(false);
      await refreshTournamentState(selectedTourneyId, activeClub.id);
      showToast('success', 'Đã cập nhật thông tin giải đấu.');
    } catch (err: any) {
      console.error('Failed to update tournament:', err);
      setCreateFormError(err.message || 'Không thể cập nhật giải đấu.');
    } finally {
      setSavingAction(null);
    }
  };

  const handleDeleteTournament = () => {
    if (!selectedTourneyId || !activeClub || savingAction) return;
    if (!isClubAdmin) {
      showToast('error', 'Chỉ Admin CLB mới có quyền xóa giải đấu. Vui lòng đăng nhập Admin!');
      return;
    }
    const detail = activeTourneyDetail;
    const tournament = detail?.tournament;
    if (!tournament) return;
    const teamCount = detail?.teams.length || 0;
    const matchCount = detail?.matches.length || 0;
    const hasStartedOrResults =
      tournament.status !== 'scheduled' ||
      Boolean(detail?.matches.some((m) => m.status === 'completed'));
    const message = hasStartedOrResults
      ? `Giải "${tournament.name}" đã bắt đầu hoặc đã có kết quả thi đấu. Xóa giải sẽ xóa vĩnh viễn toàn bộ ${teamCount} đội, ${matchCount} trận và mọi kết quả, thống kê liên quan. Không thể hoàn tác.`
      : `Toàn bộ thông tin giải "${tournament.name}", đội/cặp đấu và lịch thi đấu sẽ bị xóa vĩnh viễn và không thể hoàn tác.`;
    setDeleteError(null);
    setDeleteConfirm({
      tournamentId: selectedTourneyId,
      name: tournament.name,
      warning: hasStartedOrResults,
      message,
    });
  };

  const confirmDeleteTournament = async () => {
    if (!deleteConfirm || !activeClub || savingAction) return;
    if (!isClubAdmin) {
      setDeleteError('Chỉ Admin CLB mới có quyền xóa giải đấu. Vui lòng đăng nhập Admin!');
      return;
    }
    const { tournamentId, name: deletedName } = deleteConfirm;
    setSavingAction('delete-tournament');
    setDeleteError(null);
    setStartError(null);
    try {
      await api.deleteTournament(tournamentId, getAuthTokenForClub(activeClub.id));
      setStoredFocusTournamentId(activeClub.id, null);
      setRecordingMatch(null);
      setEditingMatch(null);
      setShowAddMatchModal(false);
      setShowPodiumModal(false);
      setIsEditingTournament(false);
      setShowCreateModal(false);
      setScheduleMessage(null);
      setDeleteConfirm(null);
      setActiveTab('info');
      showToast('success', `Đã xóa giải đấu "${deletedName}".`);
      await loadTournaments(activeClub.id);
    } catch (err: any) {
      console.error('[tournaments] Không xóa được giải đấu:', {
        tournamentId,
        status: err?.status,
        error: err,
      });
      if (err?.status === 401 || err?.status === 403) {
        handleClubAccessError(activeClub.id, err);
      }
      const message = getApiErrorMessage(err, 'Không thể xóa giải đấu, vui lòng thử lại.');
      setDeleteError(message);
      showToast('error', message);
    } finally {
      setSavingAction(null);
    }
  };

  const handleAddTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTourneyId || !activeClub || savingAction) return;
    if (!isClubAdmin) {
      setTeamFormError('Chỉ Admin CLB mới có quyền thêm đội vào giải. Vui lòng đăng nhập Admin.');
      return;
    }
    if (isTournamentCompleted) {
      setTeamFormError('Giải đấu đã kết thúc, không thể thêm đội/cặp đấu.');
      return;
    }
    if (!teamName.trim()) {
      setTeamFormError('Vui lòng nhập tên đội hoặc cặp đấu.');
      return;
    }

    if (!teamFormCategory) {
      setTeamFormError('Giải đấu chưa có hạng mục thi đấu. Vui lòng tạo hạng mục ở tab Thông Tin.');
      return;
    }
    const isDoubles = (teamFormCategory.matchType || 'doubles') === 'doubles';
    const player1IsGuest = player1Id === GUEST_PLAYER;
    const player2IsGuest = isDoubles && player2Id === GUEST_PLAYER;
    if (player1IsGuest && !player1GuestName.trim()) {
      setTeamFormError('Vui lòng nhập tên VĐV khách hoặc bỏ chọn "Khách ngoài CLB".');
      return;
    }
    if (player2IsGuest && !player2GuestName.trim()) {
      setTeamFormError('Vui lòng nhập tên VĐV khách hoặc bỏ chọn "Khách ngoài CLB".');
      return;
    }

    const player1 = player1Id && !player1IsGuest ? Number(player1Id) : null;
    const player2 = isDoubles && player2Id && !player2IsGuest ? Number(player2Id) : null;
    if (player1 !== null && player1 === player2) {
      setTeamFormError('Một VĐV không thể thi đấu ở cả hai vị trí.');
      return;
    }
    const hasPlayer1 = player1 !== null || player1IsGuest;
    const hasPlayer2 = isDoubles && (player2 !== null || player2IsGuest);
    if (!teamPending) {
      if (!hasPlayer1 && !hasPlayer2) {
        setTeamFormError(
          'Không thể tạo đội chỉ có tên mà chưa có VĐV. Hãy thêm VĐV hoặc đánh dấu đội "Chờ bổ sung" (đội chờ bổ sung sẽ không được xếp lịch).'
        );
        return;
      }
      if (isDoubles && !(hasPlayer1 && hasPlayer2)) {
        setTeamFormError(
          'Cặp đôi cần đủ 2 VĐV để xếp lịch. Nếu chưa đủ người, hãy đánh dấu đội "Chờ bổ sung".'
        );
        return;
      }
    }

    setSavingAction('team');
    setTeamFormError(null);
    try {
      await api.addTournamentTeam(selectedTourneyId, {
        name: teamName.trim(),
        categoryId: teamFormCategory.id,
        groupId: teamGroupId ? Number(teamGroupId) : null,
        player1Id: player1,
        player2Id: player2,
        player1Name: player1IsGuest ? player1GuestName.trim() : null,
        player2Name: player2IsGuest ? player2GuestName.trim() : null,
        level: teamLevel,
        gender: teamGender,
        isPending: teamPending,
      }, getAuthTokenForClub(activeClub.id));

      setTeamName('');
      setTeamGroupId('');
      setPlayer1Id('');
      setPlayer2Id('');
      setPlayer1GuestName('');
      setPlayer2GuestName('');
      setTeamLevel('');
      setTeamGender('');
      setTeamPending(false);
      setScheduleMessage(null);
      await loadDetail(selectedTourneyId);
      showToast('success', teamPending ? 'Đã thêm đội chờ bổ sung (chưa xếp lịch).' : 'Đã thêm đội vào giải.');
    } catch (err: any) {
      console.error('Failed to add team:', err);
      setTeamFormError(err.message || 'Không thể thêm đội thi đấu.');
    } finally {
      setSavingAction(null);
    }
  };

  const openEditTeamModal = (team: TournamentTeam) => {
    if (isTournamentCompleted) {
      showToast('error', 'Giải đấu đã kết thúc, không thể sửa đội/cặp đấu.');
      return;
    }
    setEditingTeam(team);
    setEditTeamError(null);
    setEditTeamName(team.name || '');
    setEditTeamCategoryId(
      team.categoryId != null ? String(team.categoryId) : firstCategoryId != null ? String(firstCategoryId) : ''
    );
    setEditTeamGroupId(team.groupId ? String(team.groupId) : '');
    setEditTeamPlayer1Id(team.player1Id ? String(team.player1Id) : team.player1Name ? GUEST_PLAYER : '');
    setEditTeamPlayer2Id(team.player2Id ? String(team.player2Id) : team.player2Name ? GUEST_PLAYER : '');
    setEditTeamPlayer1GuestName(team.player1Id ? '' : team.player1Name || '');
    setEditTeamPlayer2GuestName(team.player2Id ? '' : team.player2Name || '');
    setEditTeamLevel(team.level || '');
    setEditTeamGender(team.gender || '');
    setEditTeamPending(Boolean(team.isPending));
  };

  const handleUpdateTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTourneyId || !editingTeam || !activeClub || savingAction) return;
    if (!isClubAdmin) {
      setEditTeamError('Chỉ Admin CLB mới có quyền chỉnh sửa đội/cặp đấu. Vui lòng đăng nhập Admin.');
      return;
    }
    if (isTournamentCompleted) {
      setEditTeamError('Giải đấu đã kết thúc, không thể sửa đội/cặp đấu.');
      return;
    }
    if (!editTeamName.trim()) {
      setEditTeamError('Vui lòng nhập tên đội hoặc cặp đấu.');
      return;
    }
    const editCategory =
      tournamentCategories.find((c) => String(c.id) === editTeamCategoryId) || tournamentCategories[0] || null;
    const isDoubles = (editCategory?.matchType || 'doubles') === 'doubles';
    const p1Guest = editTeamPlayer1Id === GUEST_PLAYER;
    const p2Guest = isDoubles && editTeamPlayer2Id === GUEST_PLAYER;
    if (p1Guest && !editTeamPlayer1GuestName.trim()) {
      setEditTeamError('Vui lòng nhập tên VĐV khách hoặc bỏ chọn "Khách ngoài CLB".');
      return;
    }
    if (p2Guest && !editTeamPlayer2GuestName.trim()) {
      setEditTeamError('Vui lòng nhập tên VĐV khách hoặc bỏ chọn "Khách ngoài CLB".');
      return;
    }
    const p1 = editTeamPlayer1Id && !p1Guest ? Number(editTeamPlayer1Id) : null;
    const p2 = isDoubles && editTeamPlayer2Id && !p2Guest ? Number(editTeamPlayer2Id) : null;
    if (p1 !== null && p1 === p2) {
      setEditTeamError('Một VĐV không thể thi đấu ở cả hai vị trí.');
      return;
    }
    const hasP1 = p1 !== null || p1Guest;
    const hasP2 = isDoubles && (p2 !== null || p2Guest);
    if (!editTeamPending) {
      if (!hasP1 && !hasP2) {
        setEditTeamError(
          'Không thể tạo đội chỉ có tên mà chưa có VĐV. Hãy thêm VĐV hoặc đánh dấu đội "Chờ bổ sung".'
        );
        return;
      }
      if (isDoubles && !(hasP1 && hasP2)) {
        setEditTeamError(
          'Cặp đôi cần đủ 2 VĐV để xếp lịch. Nếu chưa đủ người, hãy đánh dấu đội "Chờ bổ sung".'
        );
        return;
      }
    }

    setSavingAction('team');
    setEditTeamError(null);
    try {
      await api.updateTournamentTeam(selectedTourneyId, editingTeam.id, {
        name: editTeamName.trim(),
        categoryId: editCategory?.id ?? null,
        groupId: editTeamGroupId ? Number(editTeamGroupId) : null,
        player1Id: p1,
        player2Id: p2,
        player1Name: p1Guest ? editTeamPlayer1GuestName.trim() : null,
        player2Name: p2Guest ? editTeamPlayer2GuestName.trim() : null,
        level: editTeamLevel,
        gender: editTeamGender,
        isPending: editTeamPending,
      }, getAuthTokenForClub(activeClub.id));
      setEditingTeam(null);
      await loadDetail(selectedTourneyId);
      showToast('success', 'Đã cập nhật đội/cặp đấu.');
    } catch (err: any) {
      console.error('Failed to update team:', err);
      setEditTeamError(getApiErrorMessage(err, 'Không thể cập nhật đội/cặp đấu.'));
    } finally {
      setSavingAction(null);
    }
  };

  const openDeleteTeamConfirm = (team: TournamentTeam) => {
    if (isTournamentCompleted) {
      showToast('error', 'Giải đấu đã kết thúc, không thể xóa đội/cặp đấu.');
      return;
    }
    const related = (activeTourneyDetail?.matches || []).filter(
      (m) => m.team1Id === team.id || m.team2Id === team.id
    );
    const completedRelated = related.filter((m) => m.status === 'completed');
    let message = `Xóa đội "${team.name}" khỏi giải? `;
    if (completedRelated.length > 0) {
      message +=
        `Đội đã có ${completedRelated.length} trận có kết quả thi đấu nên hệ thống sẽ chặn xóa để giữ nguyên BXH và lịch sử. ` +
        'Nếu cần thay đổi, hãy sửa tên/VĐV của đội hoặc xóa kết quả trận liên quan trước.';
    } else if (related.length > 0) {
      message +=
        `Có ${related.length} trận chưa đấu liên quan đội này; các trận đó cũng sẽ bị xóa và BXH/thống kê được tính lại. ` +
        'Không thể hoàn tác.';
    } else {
      message += 'Bảng xếp hạng và thống kê sẽ được tính lại. Không thể hoàn tác.';
    }
    setTeamDeleteError(null);
    setTeamDeleteConfirm({ team, message });
  };

  const confirmDeleteTeam = async () => {
    if (!teamDeleteConfirm || !selectedTourneyId || !activeClub || savingAction) return;
    if (!isClubAdmin) {
      setTeamDeleteError('Chỉ Admin CLB mới có quyền xóa đội/cặp đấu. Vui lòng đăng nhập Admin.');
      return;
    }
    setSavingAction('team');
    setTeamDeleteError(null);
    try {
      await api.deleteTournamentTeam(
        selectedTourneyId,
        teamDeleteConfirm.team.id,
        getAuthTokenForClub(activeClub.id)
      );
      const name = teamDeleteConfirm.team.name;
      setTeamDeleteConfirm(null);
      if (editingTeam?.id === teamDeleteConfirm.team.id) setEditingTeam(null);
      await loadDetail(selectedTourneyId);
      showToast('success', `Đã xóa đội "${name}" và tính lại bảng xếp hạng.`);
    } catch (err: any) {
      console.error('Failed to delete team:', err);
      if (err?.status === 401 || err?.status === 403) {
        handleClubAccessError(activeClub.id, err);
      }
      setTeamDeleteError(getApiErrorMessage(err, 'Không thể xóa đội/cặp đấu.'));
    } finally {
      setSavingAction(null);
    }
  };

  const openCreateCategoryForm = () => {
    setEditingCategory(null);
    setCategoryFormError(null);
    setCategoryForm({
      name: '',
      format: activeTourneyDetail?.tournament.format || 'group_stage_knockout',
      matchType: 'doubles',
      pairGender: '',
      level: '',
      groupCount: 2,
      hasThirdPlaceMatch: Boolean(activeTourneyDetail?.tournament.hasThirdPlaceMatch),
    });
    setCategoryFormOpen(true);
  };

  const openEditCategoryForm = (category: TournamentCategory) => {
    setEditingCategory(category);
    setCategoryFormError(null);
    const groupsInCategory = (activeTourneyDetail?.groups || []).filter(
      (g) => g.categoryId === category.id
    );
    setCategoryForm({
      name: category.name || '',
      format: category.format || 'group_stage_knockout',
      matchType: category.matchType || 'doubles',
      pairGender: (category.pairGender || '') as CategoryFormState['pairGender'],
      level: category.level || '',
      groupCount: Math.max(1, groupsInCategory.length || 1),
      hasThirdPlaceMatch: Boolean(category.hasThirdPlaceMatch),
    });
    setCategoryFormOpen(true);
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTourneyId || !activeClub || categorySaving) return;
    if (!isClubAdmin) {
      setCategoryFormError('Chỉ Admin CLB mới có quyền quản lý hạng mục. Vui lòng đăng nhập Admin.');
      return;
    }
    if (isTournamentCompleted) {
      setCategoryFormError('Giải đấu đã kết thúc, không thể thêm/sửa hạng mục.');
      return;
    }
    if (categoryForm.matchType === 'singles' && categoryForm.pairGender === 'mixed') {
      setCategoryFormError('Thể thức 1-1 không thể là Đôi nam nữ. Vui lòng chọn Đơn nam hoặc Đơn nữ.');
      return;
    }
    if (categoryForm.format !== 'knockout' && categoryForm.groupCount > publicConfig.maxTournamentGroups) {
      setCategoryFormError(`Số bảng tối đa hiện tại là ${publicConfig.maxTournamentGroups} bảng.`);
      return;
    }
    const fallbackName = defaultCategoryName(
      categoryForm.matchType,
      categoryForm.pairGender,
      categoryForm.level.trim()
    );
    const name = categoryForm.name.trim() || fallbackName;
    if (!name) {
      setCategoryFormError('Vui lòng nhập tên hạng mục.');
      return;
    }
    setCategorySaving(true);
    setCategoryFormError(null);
    try {
      const payload = {
        name,
        format: categoryForm.format,
        matchType: categoryForm.matchType,
        pairGender: categoryForm.pairGender,
        level: categoryForm.level.trim(),
        groupCount: categoryForm.format === 'knockout' ? 1 : categoryForm.groupCount,
        autoAdvanceKnockout: activeTourneyDetail?.tournament.autoAdvanceKnockout ?? true,
        hasThirdPlaceMatch: categoryForm.hasThirdPlaceMatch,
      };
      let saved: TournamentCategory;
      if (editingCategory) {
        saved = await api.updateTournamentCategory(
          selectedTourneyId,
          editingCategory.id,
          payload,
          getAuthTokenForClub(activeClub.id)
        );
      } else {
        saved = await api.createTournamentCategory(
          selectedTourneyId,
          payload,
          getAuthTokenForClub(activeClub.id)
        );
      }
      setCategoryFormOpen(false);
      setEditingCategory(null);
      await loadDetail(selectedTourneyId);
      if (saved?.id) setCategoryFilter(saved.id);
      showToast('success', editingCategory ? 'Đã cập nhật hạng mục.' : 'Đã thêm hạng mục mới.');
    } catch (err: any) {
      console.error('Failed to save category:', err);
      setCategoryFormError(getApiErrorMessage(err, 'Không thể lưu hạng mục.'));
    } finally {
      setCategorySaving(false);
    }
  };

  const confirmDeleteCategory = async () => {
    if (!categoryDeleteConfirm || !selectedTourneyId || !activeClub || categorySaving) return;
    if (!isClubAdmin) {
      setCategoryDeleteError('Chỉ Admin CLB mới có quyền xóa hạng mục. Vui lòng đăng nhập Admin.');
      return;
    }
    const target = categoryDeleteConfirm;
    setCategorySaving(true);
    setCategoryDeleteError(null);
    try {
      await api.deleteTournamentCategory(
        selectedTourneyId,
        target.id,
        getAuthTokenForClub(activeClub.id)
      );
      setCategoryDeleteConfirm(null);
      await loadDetail(selectedTourneyId);
      setCategoryFilter((prev) => (prev === target.id ? 'all' : prev));
      showToast('success', `Đã xóa hạng mục "${target.name}".`);
    } catch (err: any) {
      console.error('Failed to delete category:', err);
      setCategoryDeleteError(getApiErrorMessage(err, 'Không thể xóa hạng mục.'));
    } finally {
      setCategorySaving(false);
    }
  };

  const handleStartTournament = async () => {
    if (!selectedTourneyId || !activeClub || startingTournament) return;
    if (!isClubAdmin) {
      showToast('error', 'Chỉ Admin CLB mới có quyền bắt đầu giải. Vui lòng đăng nhập Admin!');
      return;
    }
    if (startTournamentBlockedReason) {
      setStartError(startTournamentBlockedReason);
      showToast('error', startTournamentBlockedReason);
      return;
    }
    setStartError(null);
    setStartingTournament(true);
    try {
      await api.startTournament(selectedTourneyId, getAuthTokenForClub(activeClub.id));
      setStoredFocusTournamentId(activeClub.id, selectedTourneyId);
      setActiveTab('schedule');
      await refreshTournamentState(selectedTourneyId, activeClub.id);
      persistTournamentUrl(activeClub.slug, selectedTourneyId, 'schedule');
      showToast('success', 'Giải đấu đã chuyển sang trạng thái Đang diễn ra.');
    } catch (err: any) {
      const message = getApiErrorMessage(err, 'Không thể bắt đầu giải đấu, vui lòng thử lại.');
      setStartError(message);
      showToast('error', message);
    } finally {
      setStartingTournament(false);
    }
  };

  const handleImportFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setImportError(null);
    setImportPreview(null);
    if (!file) {
      setImportFileName('');
      setImportBase64(null);
      return;
    }
    setImportFileName(file.name);
    if (file.name.toLowerCase().endsWith('.xlsx')) {
      const reader = new FileReader();
      reader.onload = () => {
        setImportBase64(String(reader.result || ''));
        setImportText('');
      };
      reader.onerror = () => {
        setImportError('Không thể đọc file Excel. Vui lòng thử lại.');
        setImportBase64(null);
      };
      reader.readAsDataURL(file);
    } else {
      const reader = new FileReader();
      reader.onload = () => {
        setImportText(String(reader.result || ''));
        setImportBase64(null);
      };
      reader.onerror = () => {
        setImportError('Không thể đọc file dữ liệu. Vui lòng thử lại.');
      };
      reader.readAsText(file);
    }
  };

  const handleDownloadImportTemplate = async () => {
    if (!selectedTourneyId || !activeClub || downloadingTemplate) return;
    if (!isClubAdmin) {
      setImportError('Chỉ Admin CLB mới có quyền tải file mẫu nhập VĐV. Vui lòng đăng nhập Admin!');
      return;
    }
    setImportError(null);
    setDownloadingTemplate(true);
    try {
      const blob = await api.downloadTournamentImportTemplate(
        selectedTourneyId,
        getAuthTokenForClub(activeClub.id)
      );
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'varena-mau-nhap-vdv.xlsx';
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setImportError(err?.message || 'Không thể tải file mẫu nhập VĐV');
    } finally {
      setDownloadingTemplate(false);
    }
  };

  const handlePreviewImport = async () => {
    if (!selectedTourneyId || !activeClub) return;
    if (previewingImport) return;
    if (!isClubAdmin) {
      setImportError('Chỉ Admin CLB mới có quyền nhập danh sách VĐV. Vui lòng đăng nhập Admin!');
      return;
    }
    if (!importText.trim() && !importBase64) {
      setImportError('Vui lòng dán danh sách VĐV hoặc chọn file .xlsx / .csv để xem trước.');
      return;
    }
    if (importMode === 'auto' && importGroupCount > publicConfig.maxTournamentGroups) {
      setImportError(`Số bảng tối đa hiện tại là ${publicConfig.maxTournamentGroups} bảng.`);
      return;
    }
    setImportError(null);
    setPreviewingImport(true);
    try {
      const preview = await api.previewTournamentImport(
        selectedTourneyId,
        {
          filename: importFileName || undefined,
          text: importBase64 ? undefined : importText,
          base64Content: importBase64 || undefined,
          groupCount: importMode === 'auto' ? importGroupCount : undefined,
          mode: importMode,
        },
        getAuthTokenForClub(activeClub.id)
      );
      setImportPreview(preview);
      showToast(
        'success',
        importMode === 'existing'
          ? 'Đã tạo xem trước ghép cặp theo bảng có sẵn. Kiểm tra rồi bấm Lưu.'
          : 'Đã tạo xem trước ghép cặp và chia bảng. Kiểm tra rồi bấm Lưu.'
      );
    } catch (err: any) {
      setImportError(err?.message || 'Không thể phân tích dữ liệu nhập');
      setImportPreview(null);
    } finally {
      setPreviewingImport(false);
    }
  };

  const movePreviewTeam = (fromGroupIndex: number, teamIndex: number, toGroupIndex: number) => {
    setImportPreview((current) => {
      if (!current || fromGroupIndex === toGroupIndex) return current;
      const groups: ImportGroup[] = current.groups.map((group) => ({ ...group, teams: [...group.teams] }));
      const [moved] = groups[fromGroupIndex].teams.splice(teamIndex, 1);
      if (!moved) return current;
      groups[toGroupIndex].teams.push(moved);
      return { ...current, groups };
    });
  };

  const removePreviewTeam = (groupIndex: number, teamIndex: number) => {
    setImportPreview((current) => {
      if (!current) return current;
      const groups: ImportGroup[] = current.groups.map((group) => ({ ...group, teams: [...group.teams] }));
      groups[groupIndex].teams.splice(teamIndex, 1);
      return { ...current, groups };
    });
  };

  const renamePreviewGroup = (groupIndex: number, name: string) => {
    setImportPreview((current) => {
      if (!current) return current;
      const groups = current.groups.map((group, index) => (index === groupIndex ? { ...group, name } : group));
      return { ...current, groups };
    });
  };

  const addPreviewGroup = () => {
    setImportPreview((current) => {
      if (!current) return current;
      if (current.groups.length >= current.maxGroups) return current;
      const nextIndex = current.groups.length;
      const letter = String.fromCharCode(65 + nextIndex);
      const groups = [...current.groups, { name: `Bảng ${letter}`, teams: [] as ImportTeam[] }];
      return { ...current, groups, groupCount: groups.length };
    });
  };

  const removePreviewGroup = (groupIndex: number) => {
    setImportPreview((current) => {
      if (!current || current.groups.length <= 1) return current;
      if (current.groups[groupIndex].teams.length > 0) return current;
      const groups = current.groups.filter((_, index) => index !== groupIndex);
      return { ...current, groups, groupCount: groups.length };
    });
  };

  const handleSaveImport = async () => {
    if (!selectedTourneyId || !activeClub || !importPreview || savingImport) return;
    if (!isClubAdmin) {
      setImportError('Chỉ Admin CLB mới có quyền lưu danh sách VĐV. Vui lòng đăng nhập Admin!');
      return;
    }
    const totalTeams = importPreview.groups.reduce((sum, group) => sum + group.teams.length, 0);
    if (totalTeams === 0) {
      setImportError('Chưa có đội nào trong bản xem trước để lưu.');
      return;
    }
    setImportError(null);
    setSavingImport(true);
    try {
      const payloadGroups: ImportSaveGroupInput[] = importPreview.groups.map((group) => ({
        name: group.name.trim(),
        teams: group.teams.map((team) => ({
          name: team.name,
          level: team.level,
          gender: team.gender,
          isPending: team.isPending,
          player1: team.player1
            ? {
                name: team.player1.name,
                level: team.player1.level,
                gender: team.player1.gender,
                phone: team.player1.phone || null,
              }
            : null,
          player2: team.player2
            ? {
                name: team.player2.name,
                level: team.player2.level,
                gender: team.player2.gender,
                phone: team.player2.phone || null,
              }
            : null,
        })),
      }));
      const result = await api.saveTournamentImport(
        selectedTourneyId,
        payloadGroups,
        getAuthTokenForClub(activeClub.id)
      );
      setImportPreview(null);
      setImportText('');
      setImportFileName('');
      setImportBase64(null);
      setImportError(null);
      await loadDetail(selectedTourneyId);
      showToast('success', result.message || 'Đã lưu danh sách VĐV vào giải.');
    } catch (err: any) {
      setImportError(err?.message || 'Không thể lưu danh sách VĐV');
    } finally {
      setSavingImport(false);
    }
  };

  const handleUpdateMatchScore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTourneyId || !recordingMatch || !activeClub || savingAction) return;
    if (!isClubAdmin) {
      setScoreFormError('Chỉ Admin CLB mới có quyền nhập tỉ số giải đấu. Vui lòng đăng nhập Admin.');
      return;
    }
    if (isTournamentScheduled) {
      setScoreFormError("Giải đấu chưa bắt đầu. Vui lòng bấm 'Bắt Đầu Giải' trước khi nhập kết quả.");
      return;
    }
    if (recordingMatch.team1Id == null || recordingMatch.team2Id == null) {
      setScoreFormError('Trận đấu chưa đủ hai đội để xác định đội thắng.');
      return;
    }
    const validation = validateManualScoreInput(
      scoreSets,
      recordingRules,
      recordingMatch.team1Id,
      recordingMatch.team2Id,
      matchWinnerTeamId
    );
    if (validation.error) {
      setScoreFormError(validation.error);
      return;
    }

    setSavingAction('score');
    setScoreFormError(null);
    try {
      await api.updateTournamentMatchScore(selectedTourneyId, recordingMatch.id, {
        score: validation.scoreText,
        winnerTeamId: validation.winnerTeamId,
        pointsDiff: validation.pointsDiff,
      }, getAuthTokenForClub(activeClub.id));

      setRecordingMatch(null);
      setScoreSets([]);
      clearLiveErrorForMatch(recordingMatch.id);
      await refreshTournamentState(selectedTourneyId, activeClub.id);
      showToast('success', `Đã lưu tỉ số ${validation.scoreText} và cập nhật bảng xếp hạng.`);
    } catch (err: any) {
      console.error('Failed to update match score:', err);
      setScoreFormError(getApiErrorMessage(err, 'Không thể cập nhật kết quả trận.'));
    } finally {
      setSavingAction(null);
    }
  };

  const handleSavePodium = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTourneyId || !activeClub || savingAction) return;
    if (!isClubAdmin) {
      setPodiumFormError('Chỉ Admin CLB mới có quyền cập nhật bục vinh danh. Vui lòng đăng nhập Admin.');
      return;
    }
    if (!champName.trim()) {
      setPodiumFormError('Vui lòng nhập tên đội vô địch (Hạng 1).');
      return;
    }

    setSavingAction('podium');
    setPodiumFormError(null);
    try {
      await api.updateTournamentPodium(selectedTourneyId, {
        championTeam: champName.trim(),
        runnerUpTeam: runnerUpName,
        thirdPlaceTeam: thirdPlaceName,
        status: 'completed',
      }, getAuthTokenForClub(activeClub.id));

      setShowPodiumModal(false);
      confetti({
        particleCount: 150,
        spread: 100,
        origin: { y: 0.5 },
        colors: ['#f59e0b', '#e2e8f0', '#b45309', '#10b981'],
      });

      await refreshTournamentState(selectedTourneyId, activeClub.id);
      showToast('success', 'Đã lưu bục vinh danh.');
    } catch (err: any) {
      console.error('Failed to save podium:', err);
      setPodiumFormError(err.message || 'Không thể lưu kết quả vinh danh.');
    } finally {
      setSavingAction(null);
    }
  };

  const triggerChampionCelebration = () => {
    confetti({
      particleCount: 120,
      spread: 90,
      origin: { y: 0.6 },
      colors: ['#f59e0b', '#fbbf24', '#10b981', '#38bdf8'],
    });
  };

  const openManualScoreModal = (match: TournamentMatch) => {
    clearLiveErrorForMatch(match.id);
    if (isTournamentScheduled) {
      showToast('error', "Giải đấu chưa bắt đầu. Vui lòng bấm 'Bắt Đầu Giải' trước khi nhập kết quả.");
      return;
    }
    const rules = rulesForMatch(match);
    const maxSets = manualScoreMaxSets(rules);
    const parsed = match.status === 'completed' ? scoreTextParts(match.score) : [];
    const rowCount = Math.max(maxSets, parsed.length);
    const rows: Array<{ t1: string; t2: string }> = [];
    for (let i = 0; i < rowCount; i += 1) {
      const part = parsed[i];
      rows.push(part ? { t1: String(part[0]), t2: String(part[1]) } : { t1: '', t2: '' });
    }
    setRecordingMatch(match);
    setScoreSets(rows);
    setScoreFormError(null);
    setMatchWinnerTeamId(match.status === 'completed' ? match.winnerTeamId || null : null);
  };

  const openRecordMatchModal = (match: TournamentMatch) => {
    openManualScoreModal(match);
  };

  const handleResetMatchResult = async () => {
    if (!selectedTourneyId || !recordingMatch || !activeClub || savingAction) return;
    if (!isClubAdmin) {
      setScoreFormError('Chỉ Admin CLB mới có quyền xóa kết quả trận đấu. Vui lòng đăng nhập Admin.');
      return;
    }
    if (isTournamentCompleted) {
      setScoreFormError('Giải đấu đã kết thúc, không thể xóa kết quả trận đấu.');
      return;
    }
    if (
      !window.confirm(
        'Xóa kết quả trận này và đưa trận về trạng thái Chưa đấu? Bảng xếp hạng và thống kê sẽ được tính lại.'
      )
    ) {
      return;
    }
    setSavingAction('reset-score');
    setScoreFormError(null);
    try {
      await api.resetTournamentMatchResult(
        selectedTourneyId,
        recordingMatch.id,
        getAuthTokenForClub(activeClub.id)
      );
      setRecordingMatch(null);
      clearLiveErrorForMatch(recordingMatch.id);
      await loadDetail(selectedTourneyId);
      showToast('success', 'Đã xóa kết quả trận và tính lại bảng xếp hạng.');
    } catch (err: any) {
      setScoreFormError(err.message || 'Không thể xóa kết quả trận.');
    } finally {
      setSavingAction(null);
    }
  };

  const openEditMatchModal = (match: TournamentMatch) => {
    if (isTournamentCompleted) {
      showToast('error', 'Giải đấu đã kết thúc, không thể sửa lịch hoặc xếp cặp trận.');
      return;
    }
    setEditingMatch(match);
    setEditMatchError(null);
    setEditMatchCategoryId(
      match.categoryId != null ? String(match.categoryId) : firstCategoryId != null ? String(firstCategoryId) : ''
    );
    setEditMatchStage(match.stage as KnockoutMatchDraft['stage']);
    setEditMatchRoundName(match.roundName || '');
    setEditMatchGroupId(match.groupId ? String(match.groupId) : '');
    setEditMatchTeam1Id(match.team1Id ? String(match.team1Id) : '');
    setEditMatchTeam2Id(match.team2Id ? String(match.team2Id) : '');
    const timeValue = toTimeInputValue(match.scheduledAt);
    setEditMatchScheduledAt(timeValue);
    setEditMatchLegacyTime(
      match.scheduledAt && !timeValue ? match.scheduledAt : ''
    );
    setEditMatchCourtId(match.courtId ? String(match.courtId) : '');
  };

  const handleEditTournamentMatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTourneyId || !editingMatch || !activeClub || savingAction) return;
    setEditMatchError(null);
    if (!isClubAdmin) {
      setEditMatchError('Chỉ Admin CLB mới có quyền chỉnh sửa trận đấu. Vui lòng đăng nhập Admin!');
      return;
    }
    if (isTournamentCompleted) {
      setEditMatchError('Giải đấu đã kết thúc, không thể sửa lịch hoặc xếp cặp trận.');
      return;
    }
    if (!editMatchTeam1Id || !editMatchTeam2Id) {
      setEditMatchError('Vui lòng chọn cả Đội 1 và Đội 2');
      return;
    }
    if (editMatchTeam1Id === editMatchTeam2Id) {
      setEditMatchError('Hai đội đối đầu phải khác nhau');
      return;
    }

    setSavingAction('match-edit');
    try {
      await api.updateTournamentMatch(
        selectedTourneyId,
        editingMatch.id,
        {
          categoryId: editMatchCategoryId ? Number(editMatchCategoryId) : firstCategoryId,
          stage: editMatchStage,
          roundName: editMatchRoundName.trim() || (editMatchStage === 'group' ? 'Vòng bảng' : 'Trận đấu'),
          groupId: editMatchStage === 'group' && editMatchGroupId ? Number(editMatchGroupId) : null,
          team1Id: Number(editMatchTeam1Id),
          team2Id: Number(editMatchTeam2Id),
          scheduledAt: editMatchScheduledAt.trim(),
          courtId: editMatchCourtId ? Number(editMatchCourtId) : null,
        },
        getAuthTokenForClub(activeClub.id)
      );
      setEditingMatch(null);
      await loadDetail(selectedTourneyId);
      showToast('success', 'Đã cập nhật lịch thi đấu.');
    } catch (err: any) {
      setEditMatchError(err.message || 'Không thể cập nhật trận đấu');
    } finally {
      setSavingAction(null);
    }
  };

  const handleDeleteTournamentMatch = async (match: TournamentMatch) => {
    if (!selectedTourneyId || !activeClub || savingAction) return;
    if (!isClubAdmin) {
      showToast('error', 'Chỉ Admin CLB mới có quyền xóa trận đấu. Vui lòng đăng nhập Admin!');
      return;
    }
    if (isTournamentCompleted) {
      showToast('error', 'Giải đấu đã kết thúc, không thể xóa trận đấu.');
      return;
    }
    if (
      !window.confirm(
        'Xóa trận đấu này khỏi lịch thi đấu? Bảng xếp hạng và thống kê sẽ được tính lại.'
      )
    ) {
      return;
    }
    setSavingAction('match-delete');
    try {
      await api.deleteTournamentMatch(
        selectedTourneyId,
        match.id,
        getAuthTokenForClub(activeClub.id)
      );
      if (recordingMatch?.id === match.id) setRecordingMatch(null);
      if (editingMatch?.id === match.id) setEditingMatch(null);
      clearLiveErrorForMatch(match.id);
      await loadDetail(selectedTourneyId);
      showToast('success', 'Đã xóa trận đấu và tính lại bảng xếp hạng.');
    } catch (err: any) {
      showToast('error', err.message || 'Không thể xóa trận đấu');
    } finally {
      setSavingAction(null);
    }
  };

  const openPodiumModal = () => {
    setPodiumFormError(null);
    const detail = activeTourneyDetail;
    if (detail) {
      const isPlaceholder = (name?: string | null) =>
        !name || !name.trim() || name === 'Chờ xác định';
      const targetCategory = activeCategory || tournamentCategories[0] || null;
      const targetMatches = targetCategory
        ? detail.matches.filter(
            (m) =>
              m.categoryId === targetCategory.id ||
              (m.categoryId == null && targetCategory.id === firstCategoryId)
          )
        : detail.matches;
      setChampName(
        isPlaceholder(targetCategory?.championTeam)
          ? isPlaceholder(detail.tournament.championTeam)
            ? ''
            : detail.tournament.championTeam || ''
          : targetCategory?.championTeam || ''
      );
      setRunnerUpName(
        isPlaceholder(targetCategory?.runnerUpTeam)
          ? detail.tournament.runnerUpTeam || ''
          : targetCategory?.runnerUpTeam || ''
      );
      setThirdPlaceName(
        isPlaceholder(targetCategory?.thirdPlaceTeam)
          ? detail.tournament.thirdPlaceTeam || ''
          : targetCategory?.thirdPlaceTeam || ''
      );

      const final = targetMatches.find(
        (m) => m.stage === 'final' && m.status === 'completed' && m.winnerTeamId
      );
      if (final) {
        const winner = detail.teams.find((t) => t.id === final.winnerTeamId);
        const loserId = final.team1Id === final.winnerTeamId ? final.team2Id : final.team1Id;
        const loser = detail.teams.find((t) => t.id === loserId);
        if (winner && isPlaceholder(targetCategory?.championTeam) && isPlaceholder(detail.tournament.championTeam)) {
          setChampName(winner.name);
        }
        if (loser && isPlaceholder(targetCategory?.runnerUpTeam) && isPlaceholder(detail.tournament.runnerUpTeam)) {
          setRunnerUpName(loser.name);
        }
      }

      const thirdPlace = targetMatches.find(
        (m) => m.stage === 'third_place' && m.status === 'completed' && m.winnerTeamId
      );
      if (thirdPlace && isPlaceholder(targetCategory?.thirdPlaceTeam) && isPlaceholder(detail.tournament.thirdPlaceTeam)) {
        const bronze = detail.teams.find((t) => t.id === thirdPlace.winnerTeamId);
        if (bronze) setThirdPlaceName(bronze.name);
      }
    }
    setShowPodiumModal(true);
  };

  const openCreateBracketMatchModal = (draft: KnockoutMatchDraft, categoryId?: number | null) => {
    if (isTournamentCompleted) {
      showToast('error', 'Giải đấu đã kết thúc, không thể thêm trận hoặc xếp lịch mới.');
      return;
    }
    const pendingIds = new Set(
      (activeTourneyDetail?.teams || []).filter((team) => team.isPending).map((team) => team.id)
    );
    setMatchFormError(null);
    setNewMatchCategoryId(
      categoryId != null
        ? String(categoryId)
        : activeCategory
          ? String(activeCategory.id)
          : firstCategoryId != null
            ? String(firstCategoryId)
            : ''
    );
    setNewMatchStage(draft.stage);
    setNewMatchRoundName(draft.roundName);
    setNewMatchGroupId('');
    setNewMatchTeam1Id(draft.team1Id && !pendingIds.has(draft.team1Id) ? String(draft.team1Id) : '');
    setNewMatchTeam2Id(draft.team2Id && !pendingIds.has(draft.team2Id) ? String(draft.team2Id) : '');
    setNewMatchScheduledAt('');
    setNewMatchCourtId('');
    setNewMatchOrderIndex(draft.orderIndex);
    setShowAddMatchModal(true);
  };

  const handleAddTournamentMatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTourneyId || !activeClub || savingAction) return;
    setMatchFormError(null);
    if (!isClubAdmin) {
      setMatchFormError('Chỉ Admin CLB mới có quyền xếp cặp trận. Vui lòng đăng nhập Admin!');
      return;
    }
    if (isTournamentCompleted) {
      setMatchFormError('Giải đấu đã kết thúc, không thể thêm trận hoặc xếp lịch mới.');
      return;
    }

    if (!newMatchTeam1Id || !newMatchTeam2Id) {
      setMatchFormError('Vui lòng chọn cả Đội 1 và Đội 2');
      return;
    }
    if (newMatchTeam1Id === newMatchTeam2Id) {
      setMatchFormError('Hai đội đối đầu phải khác nhau');
      return;
    }

    setSavingAction('match');
    try {
      await api.addTournamentMatch(
        selectedTourneyId,
        {
          categoryId: newMatchCategoryId ? Number(newMatchCategoryId) : firstCategoryId,
          stage: newMatchStage,
          roundName: newMatchRoundName.trim() || 'Trận Vòng Loại',
          groupId: newMatchStage === 'group' && newMatchGroupId ? Number(newMatchGroupId) : null,
          team1Id: Number(newMatchTeam1Id),
          team2Id: Number(newMatchTeam2Id),
          scheduledAt: newMatchScheduledAt.trim(),
          courtId: newMatchCourtId ? Number(newMatchCourtId) : null,
          orderIndex: newMatchOrderIndex,
        },
        getAuthTokenForClub(activeClub.id)
      );
      setShowAddMatchModal(false);
      await loadDetail(selectedTourneyId);
      showToast('success', 'Đã tạo cặp trận mới.');
    } catch (err: any) {
      setMatchFormError(err.message || 'Không thể tạo trận đấu');
    } finally {
      setSavingAction(null);
    }
  };

  const handleSaveCourtAssignment = async (
    match: TournamentMatch,
    input: CourtAssignmentInput
  ): Promise<string | null> => {
    if (!activeClub || !selectedTourneyId) return 'Chưa chọn giải đấu.';
    if (!isClubAdmin) {
      return 'Chỉ Admin CLB mới được xếp trận vào sân. Vui lòng đăng nhập Admin!';
    }
    if (isTournamentCompleted) {
      return 'Giải đấu đã kết thúc, không thể xếp lịch sân mới.';
    }
    const adminToken = getAuthTokenForClub(activeClub.id);
    if (!adminToken) return 'Chỉ Admin CLB mới được xếp trận vào sân. Vui lòng đăng nhập Admin!';
    if (!input.courtId) return 'Vui lòng chọn sân thi đấu.';
    const nextCourtId = Number(input.courtId);
    const nextScheduledAt = (input.scheduledAt || '').trim();
    const nextRefereeId = input.refereeId ?? null;
    const scheduleChanged =
      (match.courtId ?? null) !== nextCourtId ||
      (match.scheduledAt || '').trim() !== nextScheduledAt;
    const refereeChanged = (match.assignedRefereeId ?? null) !== nextRefereeId;
    if (!scheduleChanged && !refereeChanged) return null;

    setSavingCourtMatchId(match.id);
    setRefereeAssignError(null);
    try {
      if (scheduleChanged) {
        const updated = await api.updateTournamentMatch(
          selectedTourneyId,
          match.id,
          { courtId: nextCourtId, scheduledAt: nextScheduledAt },
          adminToken
        );
        setActiveTourneyDetail((prev) => {
          if (!prev || prev.tournament.id !== selectedTourneyId) return prev;
          return {
            ...prev,
            matches: prev.matches.map((row) =>
              row.id === match.id ? { ...row, ...updated } : row
            ),
          };
        });
        const liveSnap = liveMapRef.current[match.id];
        if (liveSnap) {
          applyLiveMap({
            ...liveMapRef.current,
            [match.id]: { ...liveSnap, courtName: updated.courtName || '' },
          });
        }
      }
      if (refereeChanged) {
        const res = await api.assignMatchReferee(
          selectedTourneyId,
          match.id,
          nextRefereeId,
          adminToken
        );
        setActiveTourneyDetail((prev) => {
          if (!prev || prev.tournament.id !== selectedTourneyId) return prev;
          return {
            ...prev,
            matches: prev.matches.map((row) =>
              row.id === match.id
                ? {
                    ...row,
                    assignedRefereeId: res.refereeId,
                    assignedRefereeName: res.refereeName,
                  }
                : row
            ),
          };
        });
      }
      await loadDetail(selectedTourneyId);
      showToast('success', 'Đã xếp trận vào sân.');
      return null;
    } catch (err: any) {
      console.error('[courts] Không xếp được trận vào sân:', {
        tournamentId: selectedTourneyId,
        matchId: match.id,
        courtId: nextCourtId,
        scheduledAt: nextScheduledAt,
        refereeId: nextRefereeId,
        status: err?.status,
        error: err,
      });
      if (err?.status === 401 || err?.status === 403) {
        handleClubAccessError(activeClub.id, err);
      }
      return getApiErrorMessage(err, 'Không thể xếp trận vào sân, vui lòng thử lại.');
    } finally {
      setSavingCourtMatchId(null);
    }
  };

  const handleUnassignMatchCourt = async (match: TournamentMatch): Promise<string | null> => {
    if (!activeClub || !selectedTourneyId) return 'Chưa chọn giải đấu.';
    if (!isClubAdmin) {
      return 'Chỉ Admin CLB mới được điều chỉnh sân thi đấu. Vui lòng đăng nhập Admin!';
    }
    if (isTournamentCompleted) {
      return 'Giải đấu đã kết thúc, không thể thay đổi lịch sân.';
    }
    const adminToken = getAuthTokenForClub(activeClub.id);
    if (!adminToken) return 'Chỉ Admin CLB mới được điều chỉnh sân thi đấu. Vui lòng đăng nhập Admin!';
    setSavingCourtMatchId(match.id);
    try {
      const updated = await api.updateTournamentMatch(
        selectedTourneyId,
        match.id,
        { courtId: null },
        adminToken
      );
      setActiveTourneyDetail((prev) => {
        if (!prev || prev.tournament.id !== selectedTourneyId) return prev;
        return {
          ...prev,
          matches: prev.matches.map((row) =>
            row.id === match.id ? { ...row, ...updated } : row
          ),
        };
      });
      const liveSnap = liveMapRef.current[match.id];
      if (liveSnap) {
        applyLiveMap({ ...liveMapRef.current, [match.id]: { ...liveSnap, courtName: '' } });
      }
      await loadDetail(selectedTourneyId);
      showToast('success', 'Đã gỡ trận khỏi sân.');
      return null;
    } catch (err: any) {
      console.error('[courts] Không gỡ được trận khỏi sân:', {
        tournamentId: selectedTourneyId,
        matchId: match.id,
        status: err?.status,
        error: err,
      });
      if (err?.status === 401 || err?.status === 403) {
        handleClubAccessError(activeClub.id, err);
      }
      return getApiErrorMessage(err, 'Không thể gỡ trận khỏi sân, vui lòng thử lại.');
    } finally {
      setSavingCourtMatchId(null);
    }
  };

  const handleAutoSchedule = async () => {
    if (!selectedTourneyId || !activeClub) return;
    if (!isClubAdmin) {
      showToast('error', 'Chỉ Admin CLB mới có quyền xếp lịch thi đấu. Vui lòng đăng nhập Admin!');
      return;
    }
    if (isTournamentCompleted) {
      showToast('error', 'Giải đấu đã kết thúc, không thể thêm trận hoặc xếp lịch mới.');
      return;
    }
    const targetCategoryId = activeCategory ? activeCategory.id : null;
    const scopeTeamsForSchedule = activeTourneyDetail
      ? activeTourneyDetail.teams.filter(
          (team) =>
            !team.isPending &&
            (targetCategoryId == null
              ? true
              : team.categoryId === targetCategoryId ||
                (team.categoryId == null && targetCategoryId === firstCategoryId))
        )
      : [];
    if (activeTourneyDetail && scopeTeamsForSchedule.length < 2) {
      setScheduleMessage(
        activeCategory
          ? `Hạng mục "${activeCategory.name}" cần ít nhất 2 đội hợp lệ (không phải đội chờ bổ sung) trước khi xếp trận.`
          : 'Cần ít nhất 2 đội hợp lệ (không phải đội chờ bổ sung) ở bước 2 trước khi xếp trận.'
      );
      return;
    }

    try {
      setScheduling(true);
      setScheduleMessage(null);
      const result = await api.autoScheduleTournament(
        selectedTourneyId,
        getAuthTokenForClub(activeClub.id),
        targetCategoryId
      );
      await loadDetail(selectedTourneyId);
      setScheduleMessage(result.message);
    } catch (err: any) {
      setScheduleMessage(err.message || 'Không thể xếp trận tự động');
    } finally {
      setScheduling(false);
    }
  };

  const openManualMatch = () => {
    const manualCategory = activeCategory || tournamentCategories[0] || null;
    const hasGroupStage = manualCategory
      ? manualCategory.format !== 'knockout'
      : activeTourneyDetail
        ? activeTourneyDetail.tournament.format !== 'knockout'
        : true;
    const teamCount = activeTourneyDetail
      ? activeTourneyDetail.teams.filter(
          (team) =>
            !team.isPending &&
            (!manualCategory ||
              team.categoryId === manualCategory.id ||
              (team.categoryId == null && manualCategory.id === firstCategoryId))
        ).length
      : 0;
    const knockoutStage = teamCount <= 2 ? 'final' : teamCount <= 4 ? 'semi_final' : 'quarter_final';
    const knockoutLabel = teamCount <= 2 ? 'Chung Kết Vô Địch' : teamCount <= 4 ? 'Bán Kết 1' : 'Tứ Kết 1';
    const scopedCount = activeTourneyDetail
      ? activeTourneyDetail.matches.filter(
          (m) =>
            !manualCategory ||
            m.categoryId === manualCategory.id ||
            (m.categoryId == null && manualCategory.id === firstCategoryId)
        ).length
      : 0;
    openCreateBracketMatchModal(
      {
        stage: hasGroupStage ? 'group' : knockoutStage,
        roundName: hasGroupStage ? 'Vòng Bảng' : knockoutLabel,
        orderIndex: scopedCount + 1,
      },
      manualCategory?.id ?? null
    );
  };

  const eligibleTeams = activeTourneyDetail
    ? activeTourneyDetail.teams.filter((team) => !team.isPending && matchesCategory(team.categoryId))
    : [];
  const pendingTeams = activeTourneyDetail
    ? activeTourneyDetail.teams.filter((team) => team.isPending && matchesCategory(team.categoryId))
    : [];
  const tournamentGroupNameById = new Map(
    (activeTourneyDetail?.groups || []).map((group) => [group.id, group.name])
  );
  const buildTeamOptions = (teams: TournamentTeam[]) =>
    teams.map((team) => ({
      value: String(team.id),
      label: team.name,
      hint: team.groupId ? tournamentGroupNameById.get(team.groupId) || undefined : undefined,
    }));
  const teamsForCategory = (categoryIdStr: string, includeIds: Array<number | null | undefined> = []) => {
    if (!activeTourneyDetail) return [];
    const parsed = Number(categoryIdStr);
    const resolvedId = Number.isFinite(parsed) && parsed > 0 ? parsed : firstCategoryId;
    return activeTourneyDetail.teams.filter((team) => {
      const inCategory =
        resolvedId == null ||
        team.categoryId === resolvedId ||
        (team.categoryId == null && resolvedId === firstCategoryId);
      if (!inCategory) return false;
      return !team.isPending || includeIds.includes(team.id);
    });
  };
  const groupsForCategory = (categoryIdStr: string) => {
    if (!activeTourneyDetail) return [];
    const parsed = Number(categoryIdStr);
    const resolvedId = Number.isFinite(parsed) && parsed > 0 ? parsed : firstCategoryId;
    return activeTourneyDetail.groups.filter(
      (group) =>
        resolvedId == null ||
        group.categoryId === resolvedId ||
        (group.categoryId == null && resolvedId === firstCategoryId)
    );
  };
  const newMatchTeamOptions = buildTeamOptions(teamsForCategory(newMatchCategoryId));
  const newMatchGroupOptions = groupsForCategory(newMatchCategoryId);
  const newMatchPendingCount = (() => {
    if (!activeTourneyDetail) return 0;
    const parsed = Number(newMatchCategoryId);
    const resolvedId = Number.isFinite(parsed) && parsed > 0 ? parsed : firstCategoryId;
    return activeTourneyDetail.teams.filter(
      (team) =>
        team.isPending &&
        (resolvedId == null ||
          team.categoryId === resolvedId ||
          (team.categoryId == null && resolvedId === firstCategoryId))
    ).length;
  })();
  const editMatchTeamOptions = buildTeamOptions(
    teamsForCategory(editMatchCategoryId, [editingMatch?.team1Id, editingMatch?.team2Id])
  );
  const editMatchGroupOptions = groupsForCategory(editMatchCategoryId);
  const editTeamCategory =
    tournamentCategories.find((c) => String(c.id) === editTeamCategoryId) ||
    tournamentCategories[0] ||
    null;
  const editTeamMatchesDoubles = (editTeamCategory?.matchType || 'doubles') === 'doubles';
  const editTeamGroups = activeTourneyDetail
    ? activeTourneyDetail.groups.filter(
        (g) =>
          !editTeamCategory ||
          g.categoryId === editTeamCategory.id ||
          (g.categoryId == null && tournamentCategories.length <= 1)
      )
    : [];
  const editTeamPlayerOptions = [
    ...members.map((m) => ({
      value: String(m.id),
      label: m.name,
      hint:
        [m.level ? getLevelLabel(m.level) : '', m.gender ? getGenderLabel(m.gender) : '']
          .filter(Boolean)
          .join(' · ') || undefined,
    })),
    { value: GUEST_PLAYER, label: 'Khách ngoài CLB (nhập tay)' },
  ];
  const recordingTeam1Name = recordingMatch && activeTourneyDetail
    ? activeTourneyDetail.teams.find((t) => t.id === recordingMatch.team1Id)?.name || 'Đội 1'
    : 'Đội 1';
  const recordingTeam2Name = recordingMatch && activeTourneyDetail
    ? activeTourneyDetail.teams.find((t) => t.id === recordingMatch.team2Id)?.name || 'Đội 2'
    : 'Đội 2';
  const nextKnockoutLabel =
    scopedGroups.length >= 4
      ? 'Tứ Kết'
      : scopedGroups.length === 2
        ? 'Bán Kết'
        : scopedGroups.length === 1
          ? 'Chung Kết'
          : 'Bán Kết';
  const hasTournamentRoster = Boolean(
    activeTourneyDetail &&
      (activeTourneyDetail.teams.length > 0 || activeTourneyDetail.matches.length > 0)
  );
  const tournamentGroupOptions = Array.from(
    { length: Math.max(1, publicConfig.maxTournamentGroups) },
    (_, index) => index + 1
  );
  const groupCountOptions = Array.from(
    new Set([
      ...tournamentGroupOptions,
      ...(activeTourneyDetail ? [Math.max(1, activeTourneyDetail.groups.length)] : []),
    ])
  ).sort((a, b) => a - b);
  const importTotalTeams = importPreview
    ? importPreview.groups.reduce((sum, group) => sum + group.teams.length, 0)
    : 0;

  const tournamentCourts: TournamentCourt[] = activeTourneyDetail?.tournament.courts || [];
  const isPodiumNameSet = (name?: string | null) =>
    Boolean(name && name.trim() && name.trim() !== 'Chờ xác định');
  const podiumEntries = tournamentCategories.length > 1
    ? tournamentCategories
        .filter((cat) => isPodiumNameSet(cat.championTeam))
        .map((cat) => ({
          key: `category-${cat.id}`,
          title: cat.name,
          meta: categoryMetaLabel(cat),
          champion: cat.championTeam || '',
          runnerUp: isPodiumNameSet(cat.runnerUpTeam) ? cat.runnerUpTeam : 'Chưa xác định',
          thirdPlace: isPodiumNameSet(cat.thirdPlaceTeam) ? cat.thirdPlaceTeam : 'Chưa xác định',
          hasThirdPlaceMatch: Boolean(cat.hasThirdPlaceMatch),
        }))
    : activeTourneyDetail && isPodiumNameSet(activeTourneyDetail.tournament.championTeam)
      ? [{
          key: 'tournament',
          title: '',
          meta: '',
          champion: activeTourneyDetail.tournament.championTeam || '',
          runnerUp: activeTourneyDetail.tournament.runnerUpTeam || 'Chưa xác định',
          thirdPlace: activeTourneyDetail.tournament.thirdPlaceTeam || 'Chưa xác định',
          hasThirdPlaceMatch: Boolean(
            tournamentCategories[0]?.hasThirdPlaceMatch ?? activeTourneyDetail.tournament.hasThirdPlaceMatch
          ),
        }]
      : [];
  const scheduleTrackCategory = activeCategory || tournamentCategories[0] || null;
  const scheduleTrackFormat =
    scheduleTrackCategory?.format || activeTourneyDetail?.tournament.format || 'group_stage_knockout';
  const scheduleAutoAdvance =
    scheduleTrackCategory?.autoAdvanceKnockout ?? activeTourneyDetail?.tournament.autoAdvanceKnockout ?? true;
  const podiumHasThirdPlace = scheduleTrackCategory
    ? Boolean(scheduleTrackCategory.hasThirdPlaceMatch)
    : Boolean(activeTourneyDetail?.tournament.hasThirdPlaceMatch);
  const standingsCategories: TournamentCategory[] =
    tournamentCategories.length === 0
      ? []
      : categoryFilterAll
        ? tournamentCategories
        : activeCategory
          ? [activeCategory]
          : [tournamentCategories[0]];
  const scheduleConflicts = activeTourneyDetail
    ? computeMatchConflicts(
        activeTourneyDetail.matches,
        activeTourneyDetail.teams,
        tournamentCourts,
        categoryNameFor,
        members
      )
    : [];
  const courtOverview = tournamentCourts.map((court) => ({
    court,
    matches: (activeTourneyDetail?.matches || [])
      .filter((m) => m.courtId === court.id)
      .slice()
      .sort(
        (a, b) =>
          (toTimeInputValue(a.scheduledAt) || '99:99').localeCompare(
            toTimeInputValue(b.scheduledAt) || '99:99'
          ) || a.orderIndex - b.orderIndex
      ),
  }));
  const unscheduledMatches = (activeTourneyDetail?.matches || []).filter((m) => !m.courtId);
  const liveCount = Object.keys(liveByMatchId).length;
  const canViewCourtsTab = isClubAdmin || refereeTabAccess === 'allowed';
  const tournamentTabs: Array<{
    tab: TournamentTab;
    title: string;
    detail: string;
    icon: React.ReactNode;
  }> = activeTourneyDetail
    ? [
        {
          tab: 'info',
          title: 'Thông Tin',
          detail: 'Thông tin & luật chơi',
          icon: <Trophy className="w-4 h-4" />,
        },
        {
          tab: 'teams',
          title: 'Đội & Bảng',
          detail: `${activeTourneyDetail.teams.length} đội · ${activeTourneyDetail.groups.length} bảng`,
          icon: <Users className="w-4 h-4" />,
        },
        {
          tab: 'courts',
          title: 'Sân Đấu',
          detail: tournamentCourts.length > 0 ? `${tournamentCourts.length} sân` : 'Chưa cấu hình sân',
          icon: <MapPin className="w-4 h-4" />,
        },
        {
          tab: 'live',
          title: 'Live',
          detail: liveCount > 0 ? `${liveCount} trận đang đấu` : 'Theo dõi · Trình chiếu',
          icon: <Radio className="w-4 h-4" />,
        },
        {
          tab: 'schedule',
          title: 'Lịch Thi Đấu',
          detail: `${activeTourneyDetail.matches.length} trận`,
          icon: <Calendar className="w-4 h-4" />,
        },
        {
          tab: 'standings',
          title: 'BXH & Nhánh',
          detail: 'Bảng xếp hạng & sơ đồ',
          icon: <Award className="w-4 h-4" />,
        },
      ]
    : [];
  const visibleTournamentTabs = tournamentTabs.filter(
    (item) => item.tab !== 'courts' || canViewCourtsTab
  );

  const formatLabel =
    activeTourneyDetail?.tournament.format === 'round_robin'
      ? 'Vòng tròn tính điểm'
      : activeTourneyDetail?.tournament.format === 'knockout'
        ? 'Loại trực tiếp (Knockout)'
        : 'Chia bảng + Loại trực tiếp';

  const handleSelectTournament = (id: number) => {
    if (!id) return;
    const target = tournaments.find((t) => t.id === id);
    setSelectedTourneyId(id);
    setShowCreateModal(false);
    setIsEditingTournament(false);
    setScheduleMessage(null);
    setStartError(null);
    const nextTab = defaultTabForTournament(target?.status, isClubAdmin || refereeTabAccess === 'allowed');
    setActiveTab(nextTab);
    if (activeClub) {
      setStoredFocusTournamentId(activeClub.id, id);
      persistTournamentUrl(activeClub.slug, id, nextTab);
    }
    loadDetail(id);
  };

  const addTournamentCourtRow = () => {
    setNewTourneyCourts((prev) => {
      if (prev.length >= MAX_TOURNAMENT_COURTS) return prev;
      const existingNames = new Set(prev.map((court) => court.name.trim().toLocaleLowerCase('vi')));
      let nextNumber = prev.length + 1;
      while (existingNames.has(`sân ${nextNumber}`)) nextNumber += 1;
      return [...prev, { name: `Sân ${nextNumber}` }];
    });
    setCreateFormError(null);
  };

  const updateTournamentCourtRow = (index: number, name: string) => {
    setNewTourneyCourts((prev) => prev.map((court, i) => (i === index ? { ...court, name } : court)));
    setCreateFormError(null);
  };

  const removeTournamentCourtRow = (index: number) => {
    setNewTourneyCourts((prev) => prev.filter((_, i) => i !== index));
    setCreateFormError(null);
  };

  const createTournamentForm = (
    <form
      onSubmit={isEditingTournament ? handleUpdateTournament : handleCreateTournament}
      noValidate
      className="bg-slate-900/90 rounded-2xl border border-slate-800 p-5 sm:p-6 space-y-4"
    >
      <fieldset disabled={savingAction !== null} className="space-y-4">
      {isEditingTournament && (
        <h3 className="text-lg font-extrabold text-white flex items-center gap-2">
          <Edit3 className="w-5 h-5 text-emerald-400" />
          Chỉnh Sửa Thông Tin Giải Đấu
        </h3>
      )}
      <div>
        <label className="text-xs font-bold text-slate-400 block mb-1">Tên Giải Đấu *</label>
        <input
          type="text"
          value={newTourneyName}
          onChange={(e) => { setNewTourneyName(e.target.value); setCreateFormError(null); }}
          placeholder="VD: Giải Cầu Lông Mở Rộng Tân Xuân 2026"
          className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
        />
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-start justify-between gap-2.5">
          <div className="min-w-0">
            <label className="text-xs font-bold text-slate-300 block">Ảnh Nền Giải Đấu (tùy chọn)</label>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Làm nền thẻ giải đấu và thẻ giải sắp diễn ra trên trang chủ. Hỗ trợ JPG, PNG, WebP — ảnh được tự động nén.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <label
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-100 cursor-pointer ${
                newTourneyBackgroundBusy ? 'opacity-60 pointer-events-none' : ''
              }`}
            >
              {newTourneyBackgroundBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ImagePlus className="w-3.5 h-3.5" />
              )}
              {newTourneyBackground ? 'Đổi Ảnh' : 'Chọn Ảnh'}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handleTournamentBackgroundChange}
                disabled={newTourneyBackgroundBusy}
                data-testid="tournament-background-input"
                className="sr-only"
              />
            </label>
            {newTourneyBackground && (
              <button
                type="button"
                onClick={() => {
                  setNewTourneyBackground('');
                  setNewTourneyBackgroundError(null);
                }}
                disabled={newTourneyBackgroundBusy}
                data-testid="tournament-background-remove"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-xs font-bold text-rose-300 cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Xóa Ảnh
              </button>
            )}
          </div>
        </div>
        {newTourneyBackground && (
          <div
            className="relative overflow-hidden rounded-lg border border-slate-800 aspect-[21/7] bg-slate-950"
            data-testid="tournament-background-preview"
          >
            <TournamentBackgroundImage src={newTourneyBackground} testId="tournament-background-preview-img" />
            <div className="absolute inset-0 bg-gradient-to-r from-slate-950/50 via-transparent to-transparent" />
            <span className="absolute left-3 bottom-2.5 text-[11px] font-bold text-white/90 bg-slate-950/60 px-2 py-1 rounded-md border border-white/10">
              Xem trước ảnh nền
            </span>
          </div>
        )}
        {newTourneyBackgroundError && (
          <p className="text-[11px] font-semibold text-rose-400 flex items-start gap-1.5">
            <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>{newTourneyBackgroundError}</span>
          </p>
        )}
      </div>

      {isEditingTournament && isTournamentCompleted ? (
        <div className="space-y-3">
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-[11px] font-semibold text-amber-200 flex items-start gap-1.5">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              Giải đấu đã kết thúc: chỉ có thể sửa Tên giải, Mô tả, Quy định/Ghi chú và Cơ cấu giải thưởng.
              Hạng mục, thể thức, bảng đấu, luật tính điểm, sân và kết quả thi đấu được khóa để giữ nguyên BXH và bục vinh danh.
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold text-slate-400 block mb-1">Mô Tả Giải</label>
              <textarea
                rows={2}
                value={newTourneyDesc}
                onChange={(e) => { setNewTourneyDesc(e.target.value); setCreateFormError(null); }}
                placeholder="Tùy chọn — để trống nếu chưa có mô tả"
                data-testid="tournament-edit-description"
                className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-slate-400 block mb-1">Quy Định / Ghi Chú</label>
              <textarea
                rows={2}
                value={newTourneyRules}
                onChange={(e) => { setNewTourneyRules(e.target.value); setCreateFormError(null); }}
                placeholder="Tùy chọn — để trống nếu chưa có quy định"
                data-testid="tournament-edit-rules"
                className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>
          <div>
            <label className="text-xs font-bold text-slate-400 block mb-1">Cơ Cấu Giải Thưởng</label>
            <input
              type="text"
              value={newTourneyPrize}
              onChange={(e) => setNewTourneyPrize(e.target.value)}
              placeholder="Tùy chọn — để trống nếu chưa có"
              className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
            />
          </div>
        </div>
      ) : (
        <>
      <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 space-y-3">
        <div>
          <p className="text-xs font-extrabold uppercase tracking-wider text-slate-300">Hạng Mục Chính</p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Một giải có thể gồm nhiều hạng mục (thể thức 2-2 hoặc 1-1), mỗi hạng mục có loại và trình độ riêng.
            Chọn &quot;Đôi nam nữ&quot; cho cặp nam + nữ; phân trình độ bằng ô &quot;Hạng&quot; (VD: A, B, Hạng 2).
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="text-xs font-bold text-slate-400 block mb-1">Bộ Môn Thi Đấu</label>
            <select
              value={newTourneySport}
              onChange={(e) => {
                const nextSport = e.target.value;
                setNewTourneySport(nextSport);
                setNewTourneyLiveRules(rulesToForm(defaultLiveRulesForSport(nextSport)));
                setCreateFormError(null);
              }}
              className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
            >
              <option value="Cầu lông">Cầu lông</option>
              <option value="Pickleball">Pickleball</option>
              <option value="Tennis">Tennis</option>
              <option value="Bóng bàn">Bóng bàn</option>
              <option value="Khác">Khác</option>
              {!SPORT_OPTIONS.includes(newTourneySport) && (
                <option value={newTourneySport}>{newTourneySport}</option>
              )}
            </select>
          </div>
          <div>
            <label className="text-xs font-bold text-slate-400 block mb-1">Thể Thức</label>
            <select
              value={newTourneyMatchType}
              onChange={(e) => {
                const next = e.target.value as 'doubles' | 'singles';
                setNewTourneyMatchType(next);
                if (next === 'singles' && newCategoryGender === 'mixed') setNewCategoryGender('');
                setCreateFormError(null);
              }}
              className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
            >
              <option value="doubles">2-2 (Đôi)</option>
              <option value="singles">1-1 (Đơn)</option>
            </select>
          </div>
          <div>
            <label className="text-xs font-bold text-slate-400 block mb-1">Loại Hạng Mục</label>
            <select
              value={newCategoryGender}
              onChange={(e) => {
                setNewCategoryGender(e.target.value as CategoryDraft['pairGender']);
                setCreateFormError(null);
              }}
              className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
            >
              {categoryTypeOptions(newTourneyMatchType).map((opt) => (
                <option key={opt.value || 'none'} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-xs font-bold text-slate-400 block mb-1">Hạng / Trình Độ</label>
            <input
              type="text"
              value={newCategoryLevel}
              onChange={(e) => { setNewCategoryLevel(e.target.value); setCreateFormError(null); }}
              placeholder="VD: A, B, Hạng 2"
              className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
            />
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="text-xs font-bold text-slate-400 block mb-1">Tên Hạng Mục (tùy chọn)</label>
            <input
              type="text"
              value={newCategoryName}
              onChange={(e) => { setNewCategoryName(e.target.value); setCreateFormError(null); }}
              placeholder={defaultCategoryName(newTourneyMatchType, newCategoryGender, newCategoryLevel.trim())}
              className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
            />
          </div>
          <div>
            <label className="text-xs font-bold text-slate-400 block mb-1">Thể Thức Thi Đấu</label>
            <select
              value={newTourneyFormat}
              onChange={(e: any) => setNewTourneyFormat(e.target.value)}
              className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
            >
              <option value="group_stage_knockout">Chia bảng + Loại trực tiếp</option>
              <option value="round_robin">Vòng tròn tính điểm</option>
              <option value="knockout">Loại trực tiếp (Knockout)</option>
            </select>
          </div>
          {newTourneyFormat !== 'knockout' ? (
            <div>
              <label className="text-xs font-bold text-slate-400 block mb-1">Số Bảng Đấu</label>
              <select
                value={groupCount}
                onChange={(e) => { setGroupCount(Number(e.target.value)); setCreateFormError(null); }}
                className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
              >
                {groupCountOptions.map((count) => (
                  <option key={count} value={count}>
                    {count} Bảng{count > 1 ? ` (${Array.from({ length: count }, (_, i) => String.fromCharCode(65 + i)).join(', ')})` : ''}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div />
          )}
        </div>
        {newTourneyFormat !== 'knockout' && (
          <p className="text-[11px] text-slate-500">
            Tối đa {publicConfig.maxTournamentGroups} bảng theo cấu hình hệ thống (VARENA_MAX_TOURNAMENT_GROUPS),
            không cố định 4 bảng.
            {isEditingTournament
              ? ' Không thể giảm số bảng nếu bảng bị bỏ vẫn còn đội hoặc trận, hoặc giải đã có kết quả thi đấu.'
              : ''}
          </p>
        )}
        {newTourneyFormat === 'group_stage_knockout' && (
          <label className="flex items-start gap-2.5 rounded-xl border border-slate-800 bg-slate-900/60 p-3 cursor-pointer">
            <input
              type="checkbox"
              checked={newTourneyAutoAdvance}
              onChange={(e) => {
                setNewTourneyAutoAdvance(e.target.checked);
                setCreateFormError(null);
              }}
              disabled={savingAction !== null}
              data-testid="tournament-auto-advance-checkbox"
              className="mt-0.5 w-4 h-4 accent-emerald-500 cursor-pointer"
            />
            <span className="space-y-0.5">
              <span className="block text-xs font-bold text-slate-200">
                Tự động xếp vòng sau theo quy tắc Nhất bảng gặp Nhì bảng
              </span>
              <span className="block text-[11px] text-slate-500">
                Khi bật, sau khi đủ kết quả vòng bảng hệ thống tự điền đội vào vòng loại trực tiếp
                (Nhất bảng A gặp Nhì bảng B…) và tự đưa đội thắng lên vòng kế tiếp đến chung kết.
                Khi tắt, bạn tự xếp cặp từng trận.
              </span>
            </span>
          </label>
        )}
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 space-y-3">
        <div>
          <label className="text-xs font-bold text-slate-400 block mb-1">Cơ Cấu Giải Thưởng</label>
          <input
            type="text"
            value={newTourneyPrize}
            onChange={(e) => setNewTourneyPrize(e.target.value)}
            placeholder="Tùy chọn — để trống nếu chưa có"
            className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
          />
        </div>
        {newTourneyFormat !== 'round_robin' && (
          <label className="flex items-start gap-2.5 rounded-xl border border-slate-800 bg-slate-900/60 p-3 cursor-pointer">
            <input
              type="checkbox"
              checked={newTourneyThirdPlace}
              onChange={(e) => {
                setNewTourneyThirdPlace(e.target.checked);
                setCreateFormError(null);
              }}
              disabled={savingAction !== null}
              data-testid="tournament-third-place-checkbox"
              className="mt-0.5 w-4 h-4 accent-emerald-500 cursor-pointer"
            />
            <span className="space-y-0.5">
              <span className="block text-xs font-bold text-slate-200">Có trận tranh hạng Ba</span>
              <span className="block text-[11px] text-slate-500">
                Bật: sau vòng bán kết hệ thống tự tạo trận tranh hạng ba giữa hai đội thua bán kết và tự ghi nhận
                đội thắng là hạng ba. Tắt: hai đội thua bán kết được ghi nhận đồng hạng ba.
              </span>
            </span>
          </label>
        )}
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 space-y-3" data-testid="tournament-extra-categories">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-xs font-extrabold uppercase tracking-wider text-slate-300">
              Các Hạng Mục Khác Trong Giải
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Cùng dùng chung trang giải, sân thi đấu, trọng tài và lịch thi đấu. Mỗi hạng mục có đội, bảng,
              kết quả và bục vinh danh riêng.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setExtraCategories((prev) => [
                ...prev,
                {
                  key: `extra-${Date.now()}-${prev.length}`,
                  name: '',
                  format: 'group_stage_knockout',
                  matchType: 'doubles',
                  pairGender: '',
                  level: '',
                  groupCount: 2,
                  hasThirdPlaceMatch: false,
                },
              ]);
              setCreateFormError(null);
            }}
            data-testid="tournament-add-category"
            className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-bold text-emerald-400 transition cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Thêm hạng mục
          </button>
        </div>
        {extraCategories.length === 0 ? (
          <p className="text-[11px] text-slate-500">
            Chưa có hạng mục phụ. Bấm &quot;Thêm hạng mục&quot; để thêm VD: Đôi nữ, Đôi nam nữ, Đôi nam hạng 2…
          </p>
        ) : (
          <div className="space-y-3">
            {extraCategories.map((extra, idx) => (
              <div
                key={extra.key}
                data-testid={`tournament-extra-category-${idx}`}
                className="rounded-lg border border-slate-800 bg-slate-900/70 p-3 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-slate-400">
                    Hạng mục {idx + 2}{extra.id ? ' · đã tạo' : ' · mới'}
                  </span>
                  {!extra.id && (
                    <button
                      type="button"
                      onClick={() => {
                        setExtraCategories((prev) => prev.filter((item) => item.key !== extra.key));
                        setCreateFormError(null);
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-[11px] font-bold text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                      Bỏ
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                  <div>
                    <label className="text-[11px] font-bold text-slate-400 block mb-1">Tên hạng mục</label>
                    <input
                      type="text"
                      value={extra.name}
                      onChange={(e) => {
                        const value = e.target.value;
                        setExtraCategories((prev) =>
                          prev.map((item) => (item.key === extra.key ? { ...item, name: value } : item))
                        );
                      }}
                      placeholder={defaultCategoryName(extra.matchType, extra.pairGender, extra.level.trim())}
                      className="w-full bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-slate-400 block mb-1">Thể thức</label>
                    <select
                      value={extra.matchType}
                      onChange={(e) => {
                        const value = e.target.value as 'doubles' | 'singles';
                        setExtraCategories((prev) =>
                          prev.map((item) =>
                            item.key === extra.key
                              ? { ...item, matchType: value, pairGender: value === 'singles' && item.pairGender === 'mixed' ? '' : item.pairGender }
                              : item
                          )
                        );
                      }}
                      className="w-full bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500"
                    >
                      <option value="doubles">2-2 (Đôi)</option>
                      <option value="singles">1-1 (Đơn)</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-slate-400 block mb-1">Loại hạng mục</label>
                    <select
                      value={extra.pairGender}
                      onChange={(e) => {
                        const value = e.target.value as CategoryDraft['pairGender'];
                        setExtraCategories((prev) =>
                          prev.map((item) => (item.key === extra.key ? { ...item, pairGender: value } : item))
                        );
                      }}
                      className="w-full bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500"
                    >
                      {categoryTypeOptions(extra.matchType).map((opt) => (
                        <option key={opt.value || 'none'} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-slate-400 block mb-1">Hạng / Trình Độ</label>
                    <input
                      type="text"
                      value={extra.level}
                      onChange={(e) => {
                        const value = e.target.value;
                        setExtraCategories((prev) =>
                          prev.map((item) => (item.key === extra.key ? { ...item, level: value } : item))
                        );
                      }}
                      placeholder="VD: A, B, Hạng 2"
                      className="w-full bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-end">
                  <div>
                    <label className="text-[11px] font-bold text-slate-400 block mb-1">Thể thức thi đấu</label>
                    <select
                      value={extra.format}
                      onChange={(e) => {
                        const value = e.target.value as CategoryDraft['format'];
                        setExtraCategories((prev) =>
                          prev.map((item) => (item.key === extra.key ? { ...item, format: value } : item))
                        );
                      }}
                      className="w-full bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500"
                    >
                      <option value="group_stage_knockout">Chia bảng + Loại trực tiếp</option>
                      <option value="round_robin">Vòng tròn tính điểm</option>
                      <option value="knockout">Loại trực tiếp (Knockout)</option>
                    </select>
                  </div>
                  {extra.format !== 'knockout' ? (
                    <div>
                      <label className="text-[11px] font-bold text-slate-400 block mb-1">Số bảng đấu</label>
                      <select
                        value={extra.groupCount}
                        onChange={(e) => {
                          const value = Number(e.target.value);
                          setExtraCategories((prev) =>
                            prev.map((item) => (item.key === extra.key ? { ...item, groupCount: value } : item))
                          );
                        }}
                        className="w-full bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500"
                      >
                        {tournamentGroupOptions.map((count) => (
                          <option key={count} value={count}>
                            {count} Bảng
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : (
                    <div />
                  )}
                  {extra.format !== 'round_robin' && (
                    <label className="flex items-center gap-2 text-[11px] font-semibold text-slate-300 pb-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={extra.hasThirdPlaceMatch}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setExtraCategories((prev) =>
                            prev.map((item) => (item.key === extra.key ? { ...item, hasThirdPlaceMatch: checked } : item))
                          );
                        }}
                        className="w-3.5 h-3.5 accent-emerald-500 cursor-pointer"
                      />
                      Có trận tranh hạng Ba
                    </label>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
        </>
      )}

      {!(isEditingTournament && isTournamentCompleted) && (
        <>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="text-xs font-bold text-slate-400 block mb-1">Ngày Bắt Đầu (dd/mm/yyyy)</label>
          <DateInputVn
            value={newTourneyStartDate}
            onChange={setNewTourneyStartDate}
            className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
          />
        </div>
        <div>
          <label className="text-xs font-bold text-slate-400 block mb-1">Ngày Kết Thúc (dd/mm/yyyy)</label>
          <DateInputVn
            value={newTourneyEndDate}
            onChange={setNewTourneyEndDate}
            className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
          />
        </div>
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-xs font-extrabold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-emerald-400" />
              Sân Thi Đấu
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Đặt tên từng sân để xếp trận, phân trọng tài và theo dõi trực tiếp theo sân (tối đa {MAX_TOURNAMENT_COURTS} sân).
              {isEditingTournament && ' Không thể xóa sân đang có trận được xếp vào.'}
            </p>
          </div>
          <button
            type="button"
            onClick={addTournamentCourtRow}
            disabled={newTourneyCourts.length >= MAX_TOURNAMENT_COURTS}
            data-testid="tournament-add-court"
            className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-bold text-emerald-400 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Thêm sân
          </button>
        </div>
        {newTourneyCourts.length === 0 ? (
          <p className="text-[11px] text-amber-300">
            Chưa có sân nào. Bạn vẫn có thể lưu giải và thêm sân sau trong phần Sửa Giải.
          </p>
        ) : (
          <div className="space-y-2">
            {newTourneyCourts.map((court, index) => (
              <div key={court.id ? `court-${court.id}` : `new-court-${index}`} className="flex items-center gap-2">
                <span className="w-12 shrink-0 text-[11px] font-bold text-slate-500">Sân {index + 1}</span>
                <input
                  type="text"
                  value={court.name}
                  maxLength={MAX_COURT_NAME_LENGTH}
                  onChange={(e) => updateTournamentCourtRow(index, e.target.value)}
                  placeholder={`VD: Sân ${index + 1} — Sân trung tâm`}
                  data-testid={`tournament-court-name-input-${index}`}
                  className="flex-1 min-w-0 bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                />
                <button
                  type="button"
                  onClick={() => removeTournamentCourtRow(index)}
                  aria-label={`Xóa ${court.name || `sân ${index + 1}`}`}
                  data-testid={`tournament-court-remove-${index}`}
                  className="shrink-0 p-2 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-400 transition cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="text-xs font-bold text-slate-400 block mb-1">Mô Tả Giải</label>
          <textarea
            rows={2}
            value={newTourneyDesc}
            onChange={(e) => setNewTourneyDesc(e.target.value)}
            placeholder={
              newTourneyFormat === 'group_stage_knockout'
                ? `VD: Thi đấu vòng bảng tính điểm, chọn đội nhất nhì mỗi bảng vào ${groupCount >= 4 ? 'tứ kết' : 'bán kết'}...`
                : 'VD: Thi đấu vòng tròn tính điểm hoặc loại trực tiếp...'
            }
            className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
          />
        </div>
        <div>
          <label className="text-xs font-bold text-slate-400 block mb-1">Quy Định / Ghi Chú</label>
          <textarea
            rows={2}
            value={newTourneyRules}
            onChange={(e) => setNewTourneyRules(e.target.value)}
            placeholder="Tùy chọn — để trống nếu chưa có quy định"
            className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
          />
        </div>
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 space-y-2">
        <div>
          <p className="text-xs font-extrabold uppercase tracking-wider text-slate-300">
            Luật Tính Điểm Trực Tiếp
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Luật tính điểm được cấu hình tại đây cho toàn bộ các trận của giải. Bàn nhập điểm của
            trọng tài sẽ dùng đúng luật này.
          </p>
        </div>
        <LiveRulesEditor
          value={newTourneyLiveRules}
          onChange={(next) => {
            setNewTourneyLiveRules(next);
            setCreateFormError(null);
          }}
          disabled={savingAction !== null}
          sportHint={newTourneySport}
          testIdPrefix="tournament-rules"
          compact
        />
        {isEditingTournament && isTournamentStarted && (
          <p className="text-[11px] text-amber-300">
            Giải đã bắt đầu: thay đổi luật chỉ áp dụng cho trận trực tiếp bắt đầu sau khi lưu.
          </p>
        )}
      </div>
        </>
      )}

      {createFormError && (
        <div
          role="alert"
          data-testid="tournament-form-error"
          className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2.5 text-xs font-semibold text-rose-200 flex items-start gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{createFormError}</span>
        </div>
      )}

      <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-800">
        {(activeTourneyDetail || isEditingTournament) && (
          <button
            type="button"
            onClick={() => {
              if (isEditingTournament) {
                setIsEditingTournament(false);
                setCreateFormError(null);
              } else {
                setShowCreateModal(false);
              }
            }}
            className="px-4 py-2 rounded-lg bg-slate-800 text-slate-300 text-xs font-bold hover:bg-slate-700 cursor-pointer"
          >
            Hủy
          </button>
        )}
        <button
          type="submit"
          className="px-5 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
        >
          {isEditingTournament ? (
            savingAction === 'edit' ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Đang lưu...
              </>
            ) : (
              <>Lưu Thay Đổi</>
            )
          ) : savingAction === 'create' ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Đang tạo giải...
            </>
          ) : (
            <>Tạo Giải &amp; Sang Tab Đội &amp; Bảng →</>
          )}
        </button>
      </div>
      </fieldset>
    </form>
  );

  return (
    <div className="space-y-8">
      {toast && (
        <div
          className={`fixed top-20 right-4 z-[60] max-w-xs p-3.5 rounded-xl border shadow-2xl flex items-start gap-2 text-xs font-semibold animate-in fade-in slide-in-from-top-2 ${
            toast.type === 'success'
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
              : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
          }`}
        >
          {toast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <span className="break-words">{toast.text}</span>
        </div>
      )}

      {/* Top Bar / Tournament Selector & Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-900/90 p-6 rounded-2xl border border-slate-800">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Trophy className="w-6 h-6 text-amber-400" />
            <h1 className="text-2xl font-extrabold text-white">
              {isClubAdmin ? 'Quản Lý Giải Đấu & Chia Bảng' : 'Giải Đấu & Bảng Xếp Hạng'}
            </h1>
            {!isClubAdmin && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-[10px] font-bold text-slate-300 uppercase tracking-wider">
                <Eye className="w-3 h-3" />
                Chỉ xem
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400">
            {isClubAdmin
              ? 'Tổ chức các giải nội bộ và mở rộng, phân bảng đấu, cập nhật kết quả và vinh danh nhà vô địch'
              : 'Theo dõi bảng đấu, lịch thi đấu, kết quả và bục vinh danh của CLB. Chỉ Admin CLB mới có quyền cập nhật.'}
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <select
            value={selectedTourneyId || ''}
            onChange={(e) => handleSelectTournament(Number(e.target.value))}
            className="bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm font-semibold text-white focus:outline-none focus:border-emerald-500 min-w-0"
          >
            {tournaments.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({getStatusMeta(t.status).label})
              </option>
            ))}
          </select>

          {isClubAdmin && (
            <button
              type="button"
              onClick={openCreateTournamentForm}
              className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm shadow-md shadow-emerald-600/20 transition cursor-pointer shrink-0"
            >
              <Plus className="w-4 h-4" />
              Tạo Giải Đấu Mới
            </button>
          )}
        </div>
      </div>

      {loadError && (
        <div className="p-3.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs font-semibold flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{loadError}</span>
        </div>
      )}

      {loading ? (
        <div className="p-12 text-center text-slate-400">Đang tải thông tin giải đấu...</div>
      ) : !activeTourneyDetail ? (
        isClubAdmin && showCreateModal ? (
          createTournamentForm
        ) : (
          <div className="p-12 text-center text-slate-400 bg-slate-900 rounded-2xl border border-slate-800 space-y-3">
            <p>Chưa có giải đấu nào trong CLB này.</p>
            {isClubAdmin && (
              <button
                type="button"
                onClick={openCreateTournamentForm}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Tạo Giải Đấu Đầu Tiên
              </button>
            )}
          </div>
        )
      ) : (
        <div className="space-y-8">
          
          {/* Tournament Overview Card & Podium Banner */}
          <div
            className={`relative overflow-hidden rounded-2xl bg-gradient-to-r from-amber-950/40 via-slate-900 to-emerald-950/40 border border-amber-500/30 p-5 sm:p-8 ${
              activeTourneyDetail.tournament.backgroundUrl ? 'min-h-[230px] sm:min-h-[280px] flex items-center' : ''
            }`}
          >
            {activeTourneyDetail.tournament.backgroundUrl && (
              <>
                <TournamentBackgroundImage
                  src={activeTourneyDetail.tournament.backgroundUrl}
                  testId="tournament-background"
                />
                <div className="absolute inset-0 bg-gradient-to-r from-slate-950/95 via-slate-950/80 to-slate-950/50" />
              </>
            )}
            <div className="relative flex flex-col lg:flex-row items-start lg:items-center justify-between gap-5 w-full">
              <div className="space-y-2 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-bold border border-emerald-500/30">
                    {activeTourneyDetail.tournament.sport || 'Cầu lông'}
                  </span>
                  {tournamentCategories.length > 1 ? (
                    tournamentCategories.map((cat) => (
                      <span
                        key={cat.id}
                        data-testid={`tournament-category-badge-${cat.id}`}
                        title={categoryMetaLabel(cat)}
                        className="text-xs px-2.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 font-bold border border-amber-500/30"
                      >
                        {cat.name}
                      </span>
                    ))
                  ) : (
                    <>
                      <span className="text-xs px-2.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 font-bold border border-amber-500/30">
                        {formatLabel}
                      </span>
                      <span className="text-xs px-2.5 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 font-bold border border-cyan-500/30">
                        {tournamentCategories[0]
                          ? categoryMetaLabel({
                              format: tournamentCategories[0].format,
                              matchType: tournamentCategories[0].matchType,
                              pairGender: tournamentCategories[0].pairGender,
                              level: tournamentCategories[0].level,
                            })
                          : activeTourneyDetail.tournament.matchType === 'doubles'
                            ? '2-2'
                            : '1-1'}
                      </span>
                    </>
                  )}
                  <span className={`text-xs px-2.5 py-0.5 rounded-full font-bold border ${getStatusMeta(activeTourneyDetail.tournament.status).className}`}>
                    {getStatusMeta(activeTourneyDetail.tournament.status).label}
                  </span>
                  {activeTourneyDetail.tournament.startDate && (
                    <span className="text-xs px-2.5 py-0.5 rounded-full bg-slate-800 text-slate-300 font-bold border border-slate-700">
                      {formatDateVn(activeTourneyDetail.tournament.startDate)}
                      {activeTourneyDetail.tournament.endDate ? ` → ${formatDateVn(activeTourneyDetail.tournament.endDate)}` : ''}
                    </span>
                  )}
                </div>
                <h2 className="text-xl sm:text-2xl font-black text-white">{activeTourneyDetail.tournament.name}</h2>
                {activeTourneyDetail.tournament.description?.trim() && (
                  <p className="text-sm text-slate-300 max-w-2xl whitespace-pre-wrap">{activeTourneyDetail.tournament.description}</p>
                )}
                {activeTourneyDetail.tournament.prizePool?.trim() && (
                  <div className="text-xs text-amber-400 font-semibold flex items-center gap-2 pt-1">
                    <Award className="w-4 h-4 shrink-0" />
                    <span>Cơ cấu giải thưởng: {activeTourneyDetail.tournament.prizePool}</span>
                  </div>
                )}
                {isClubAdmin && activeTourneyDetail.tournament.status === 'scheduled' && (
                  <p className="text-[11px] text-amber-300/90">
                    Giải chưa bắt đầu. Trạng thái sẽ tự chuyển sang Đang diễn ra khi Admin bấm
                    &quot;Bắt Đầu Giải&quot;
                    {isTourneyStartInFuture ? ` (từ ngày ${formatDateVn(tourneyStartIso)})` : ''}. Trong lúc chờ,
                    Admin vẫn có thể xếp trận vào sân, phân công trọng tài và đặt giờ dự kiến; nút bắt đầu trận sẽ
                    khả dụng sau khi giải bắt đầu.
                  </p>
                )}
                {startError && (
                  <p className="text-xs font-semibold text-rose-400 flex items-start gap-1.5">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{startError}</span>
                  </p>
                )}
              </div>

              {/* Admin-only Tournament Actions */}
              {isClubAdmin && (
                <div className="flex flex-wrap items-center gap-2.5 w-full lg:w-auto">
                  {activeTourneyDetail.tournament.status === 'scheduled' && (
                    <button
                      type="button"
                      onClick={handleStartTournament}
                      disabled={startingTournament || Boolean(startTournamentBlockedReason)}
                      title={startTournamentBlockedReason || undefined}
                      className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold shadow-md shadow-emerald-600/20 transition cursor-pointer"
                    >
                      {startingTournament ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Play className="w-4 h-4" />
                      )}
                      {startingTournament ? 'Đang bắt đầu...' : 'Bắt Đầu Giải'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={openEditTournament}
                    className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold border border-slate-700 transition cursor-pointer"
                  >
                    <Edit3 className="w-4 h-4" />
                    Sửa Giải
                  </button>
                  <button
                    type="button"
                    onClick={handleDeleteTournament}
                    disabled={savingAction !== null}
                    className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 text-xs font-bold border border-rose-500/40 transition cursor-pointer disabled:opacity-50"
                  >
                    {savingAction === 'delete-tournament' ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Trash2 className="w-4 h-4" />
                    )}
                    Xóa Giải
                  </button>
                  {!isTournamentCompleted && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowCreateModal(false);
                        setIsEditingTournament(false);
                        setActiveTab('teams');
                      }}
                      className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold border border-slate-700 transition cursor-pointer"
                    >
                      + Thêm Đội/Cặp Đấu
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={openPodiumModal}
                    className="flex items-center gap-2 px-4 sm:px-5 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-yellow-500 hover:from-amber-400 hover:to-yellow-400 text-slate-950 font-black text-xs sm:text-sm shadow-lg shadow-amber-500/20 transition cursor-pointer"
                  >
                    <Trophy className="w-4 h-4 fill-slate-950" />
                    Cập Nhật Bục Vinh Danh
                  </button>
                </div>
              )}
            </div>

            {/* Vinh Danh Vô Địch - Podium Display */}
            {podiumEntries.length > 0 && (
              <div className="relative mt-6 pt-6 border-t border-slate-800/80" data-testid="tournament-podium-banner">
                <div className="flex items-center justify-between mb-4">
                  <div className="text-xs font-bold uppercase tracking-wider text-amber-400 flex items-center gap-2">
                    <Sparkles className="w-4 h-4" />
                    Bục Vinh Danh Nhà Vô Địch (Hall of Fame)
                  </div>
                  <button
                    onClick={triggerChampionCelebration}
                    className="text-xs text-amber-300 hover:text-white flex items-center gap-1 font-semibold cursor-pointer"
                  >
                    🎉 Bắn Pháo Hoa Vinh Danh
                  </button>
                </div>

                <div className="space-y-5">
                  {podiumEntries.map((entry) => (
                    <div key={entry.key} data-testid={`podium-entry-${entry.key}`}>
                      {entry.title && (
                        <div className="mb-2.5 flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-extrabold text-white">{entry.title}</span>
                          {entry.meta && (
                            <span className="text-[11px] font-semibold text-slate-400">{entry.meta}</span>
                          )}
                        </div>
                      )}
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        {/* 1st Place - Gold */}
                        <div className="bg-gradient-to-b from-amber-500/20 to-slate-900 border-2 border-amber-400/80 rounded-2xl p-5 text-center relative shadow-xl shadow-amber-500/10">
                          <div className="absolute -top-3 left-1/2 -translate-x-1/2 bg-amber-400 text-slate-950 text-xs font-black px-3 py-0.5 rounded-full shadow">
                            🏆 NHÀ VÔ ĐỊCH
                          </div>
                          <div className="text-3xl my-2">🥇</div>
                          <div className="text-base font-extrabold text-amber-300">
                            {entry.champion}
                          </div>
                        </div>

                        {/* 2nd Place - Silver */}
                        <div className="bg-gradient-to-b from-slate-400/20 to-slate-900 border border-slate-400/60 rounded-2xl p-5 text-center relative">
                          <div className="absolute -top-3 left-1/2 -translate-x-1/2 bg-slate-300 text-slate-950 text-xs font-black px-3 py-0.5 rounded-full shadow">
                            🥈 Á QUÂN
                          </div>
                          <div className="text-3xl my-2">🥈</div>
                          <div className="text-base font-extrabold text-slate-200">
                            {entry.runnerUp}
                          </div>
                        </div>

                        {/* 3rd Place - Bronze */}
                        <div className="bg-gradient-to-b from-orange-600/20 to-slate-900 border border-orange-500/50 rounded-2xl p-5 text-center relative">
                          <div className="absolute -top-3 left-1/2 -translate-x-1/2 bg-amber-700 text-white text-xs font-black px-3 py-0.5 rounded-full shadow">
                            {entry.hasThirdPlaceMatch ? '🥉 HẠNG BA' : '🥉 ĐỒNG HẠNG BA'}
                          </div>
                          <div className="text-3xl my-2">🥉</div>
                          <div className="text-base font-extrabold text-amber-500">
                            {entry.thirdPlace}
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {tournamentCategories.length > 1 && (
            <div
              className="rounded-2xl border border-slate-800 bg-slate-900/70 p-3.5 space-y-2"
              data-testid="tournament-category-filter"
            >
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Lọc theo hạng mục (dùng chung trang giải, link khán giả, trọng tài và hệ thống sân)
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="category-filter-all"
                  onClick={() => setCategoryFilter('all')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer ${
                    categoryFilterAll
                      ? 'bg-emerald-600 border-emerald-500 text-white'
                      : 'bg-slate-950 border-slate-700 text-slate-300 hover:border-slate-600'
                  }`}
                >
                  Tất cả hạng mục ({activeTourneyDetail.teams.length} đội · {activeTourneyDetail.matches.length} trận)
                </button>
                {tournamentCategories.map((cat) => {
                  const catTeams = activeTourneyDetail.teams.filter(
                    (t) => t.categoryId === cat.id || (t.categoryId == null && cat.id === firstCategoryId)
                  ).length;
                  const catMatches = activeTourneyDetail.matches.filter(
                    (m) => m.categoryId === cat.id || (m.categoryId == null && cat.id === firstCategoryId)
                  ).length;
                  const selected = categoryFilter === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      data-testid={`category-filter-${cat.id}`}
                      onClick={() => setCategoryFilter(cat.id)}
                      title={categoryMetaLabel(cat)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer ${
                        selected
                          ? 'bg-emerald-600 border-emerald-500 text-white'
                          : 'bg-slate-950 border-slate-700 text-slate-300 hover:border-slate-600'
                      }`}
                    >
                      {cat.name} ({catTeams} đội · {catMatches} trận)
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Tab Navigator */}
          <div
            className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1"
            role="tablist"
            aria-label="Các mục giải đấu"
            data-testid="tournament-tab-bar"
          >
            {visibleTournamentTabs.map((item) => {
              const active = activeTab === item.tab;
              const showLiveDot = item.tab === 'live' && liveCount > 0;
              return (
                <button
                  key={item.tab}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`tournament-tab-${item.tab}`}
                  onClick={() => {
                    setActiveTab(item.tab);
                    if (item.tab !== 'info') {
                      setShowCreateModal(false);
                      setIsEditingTournament(false);
                    }
                  }}
                  className={`shrink-0 min-w-[132px] text-left rounded-xl border px-3.5 py-2.5 transition cursor-pointer ${
                    active
                      ? 'border-emerald-500/70 bg-emerald-950/30'
                      : 'border-slate-800 bg-slate-900/90 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span
                      className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                        active
                          ? 'bg-emerald-500 text-slate-950'
                          : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {item.icon}
                    </span>
                    <span className={`text-sm font-extrabold whitespace-nowrap ${active ? 'text-white' : 'text-slate-200'}`}>
                      {item.title}
                    </span>
                    {showLiveDot && (
                      <span className="ml-auto inline-flex items-center gap-1 rounded-full border border-rose-500/40 bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-black text-rose-300">
                        <span className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-pulse" />
                        {liveCount}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1 whitespace-nowrap">{item.detail}</div>
                </button>
              );
            })}
          </div>

          {activeTab === 'info' && (
            <div className="space-y-4">
              {isClubAdmin && showCreateModal && !isEditingTournament ? (
                createTournamentForm
              ) : (
                <>
                  {isClubAdmin && isEditingTournament && createTournamentForm}
                  <div className="bg-slate-900/90 rounded-2xl border border-slate-800 p-5 sm:p-6 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <h3 className="text-lg font-extrabold text-white flex items-center gap-2">
                        <Trophy className="w-5 h-5 text-amber-400" />
                        Thông Tin Giải Đấu
                      </h3>
                      {isClubAdmin && !isEditingTournament && (
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={openEditTournament}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white transition cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            Sửa Thông Tin
                          </button>
                          <button
                            type="button"
                            onClick={openCreateTournamentForm}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-emerald-400 transition cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Tạo Giải Mới
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                      {([
                        ['Bộ môn', activeTourneyDetail.tournament.sport || 'Cầu lông'],
                        [
                          'Hạng mục',
                          tournamentCategories.length > 1
                            ? `${tournamentCategories.length} hạng mục — ${tournamentCategories.map((c) => c.name).join(', ')}`
                            : tournamentCategories[0]
                              ? categoryMetaLabel(tournamentCategories[0])
                              : formatLabel,
                        ],
                        ['Số bảng đấu', `${activeTourneyDetail.groups.length} bảng`],
                        [
                          'Sân thi đấu',
                          tournamentCourts.length > 0
                            ? `${tournamentCourts.length} sân — ${tournamentCourts.map((court) => court.name).join(', ')}`
                            : 'Chưa cấu hình',
                        ],
                        [
                          'Thời gian',
                          activeTourneyDetail.tournament.startDate
                            ? `${formatDateVn(activeTourneyDetail.tournament.startDate)}${activeTourneyDetail.tournament.endDate ? ` → ${formatDateVn(activeTourneyDetail.tournament.endDate)}` : ''}`
                            : 'Chưa cập nhật',
                        ],
                        ...(tournamentCategories.length <= 1 &&
                        (tournamentCategories[0]?.format || activeTourneyDetail.tournament.format) !== 'round_robin'
                          ? [[
                              'Hạng ba',
                              (tournamentCategories[0]?.hasThirdPlaceMatch ?? activeTourneyDetail.tournament.hasThirdPlaceMatch)
                                ? 'Có trận tranh hạng ba'
                                : 'Đồng hạng ba (không có trận tranh hạng ba)',
                            ]]
                          : []),
                        ...(activeTourneyDetail.tournament.prizePool?.trim()
                          ? [['Cơ cấu thưởng', activeTourneyDetail.tournament.prizePool]]
                          : []),
                      ] as Array<[string, string]>).map(([label, value]) => (
                        <div key={label} className="rounded-xl bg-slate-950/70 border border-slate-800 px-3.5 py-2.5">
                          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{label}</div>
                          <div className="mt-1 font-semibold text-slate-100 break-words">{value}</div>
                        </div>
                      ))}
                    </div>

                    {(activeTourneyDetail.tournament.description?.trim() || activeTourneyDetail.tournament.rulesNote?.trim()) && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                        {activeTourneyDetail.tournament.description?.trim() && (
                          <div className="rounded-xl bg-slate-950/70 border border-slate-800 px-3.5 py-2.5">
                            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Mô tả</div>
                            <div className="mt-1 text-slate-300 whitespace-pre-wrap">
                              {activeTourneyDetail.tournament.description}
                            </div>
                          </div>
                        )}
                        {activeTourneyDetail.tournament.rulesNote?.trim() && (
                          <div className="rounded-xl bg-slate-950/70 border border-slate-800 px-3.5 py-2.5">
                            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Quy định / Ghi chú</div>
                            <div className="mt-1 text-slate-300 whitespace-pre-wrap">
                              {activeTourneyDetail.tournament.rulesNote}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {isClubAdmin && selectedTourneyId && (
                    <div
                      className="bg-slate-900/90 rounded-2xl border border-slate-800 p-5 sm:p-6 space-y-4"
                      data-testid="tournament-category-panel"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <h3 className="text-base font-extrabold text-white">Hạng Mục Thi Đấu ({tournamentCategories.length})</h3>
                          <p className="text-xs text-slate-400 mt-0.5">
                            Mỗi hạng mục có thể thức (1-1/2-2), loại hạng mục, trình độ, đội, bảng đấu, kết quả và bục
                            vinh danh riêng, cùng dùng chung sân thi đấu và trọng tài của giải.
                          </p>
                        </div>
                        {!isTournamentCompleted && (
                          <button
                            type="button"
                            onClick={openCreateCategoryForm}
                            data-testid="category-add-btn"
                            className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Thêm hạng mục
                          </button>
                        )}
                      </div>

                      {isTournamentCompleted && (
                        <p className="text-[11px] text-amber-300">
                          Giải đấu đã kết thúc: danh sách hạng mục được khóa để giữ nguyên BXH và bục vinh danh.
                        </p>
                      )}

                      {categoryDeleteConfirm && (
                        <div
                          className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 space-y-2.5"
                          data-testid="category-delete-confirm"
                        >
                          <p className="text-xs font-semibold text-rose-200">
                            Xóa hạng mục &quot;{categoryDeleteConfirm.name}&quot; khỏi giải? Hạng mục chỉ xóa được khi
                            chưa có đội và trận đấu nào; giải phải còn ít nhất 1 hạng mục. Không thể hoàn tác.
                          </p>
                          {categoryDeleteError && (
                            <p className="text-xs font-semibold text-rose-300 flex items-start gap-1.5">
                              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                              <span>{categoryDeleteError}</span>
                            </p>
                          )}
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() => void confirmDeleteCategory()}
                              disabled={categorySaving}
                              data-testid="category-delete-confirm-btn"
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-black transition cursor-pointer disabled:opacity-50"
                            >
                              {categorySaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                              Xác nhận xóa
                            </button>
                            <button
                              type="button"
                              onClick={() => { setCategoryDeleteConfirm(null); setCategoryDeleteError(null); }}
                              disabled={categorySaving}
                              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-bold transition cursor-pointer disabled:opacity-50"
                            >
                              Hủy
                            </button>
                          </div>
                        </div>
                      )}

                      {categoryFormOpen && (
                        <form
                          onSubmit={handleSaveCategory}
                          noValidate
                          className="rounded-xl border border-slate-700 bg-slate-950/70 p-4 space-y-3"
                          data-testid="category-form"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <h4 className="text-sm font-extrabold text-white">
                              {editingCategory ? `Sửa hạng mục: ${editingCategory.name}` : 'Thêm hạng mục mới'}
                            </h4>
                            <button
                              type="button"
                              onClick={() => { setCategoryFormOpen(false); setEditingCategory(null); setCategoryFormError(null); }}
                              className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                              aria-label="Đóng form hạng mục"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </div>
                          {categoryFormError && (
                            <p className="text-xs font-semibold text-rose-400 flex items-start gap-1.5" data-testid="category-form-error">
                              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                              <span>{categoryFormError}</span>
                            </p>
                          )}
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                            <div>
                              <label className="text-[11px] font-bold text-slate-400 block mb-1">Tên hạng mục</label>
                              <input
                                type="text"
                                value={categoryForm.name}
                                onChange={(e) => { setCategoryForm((prev) => ({ ...prev, name: e.target.value })); setCategoryFormError(null); }}
                                placeholder={defaultCategoryName(categoryForm.matchType, categoryForm.pairGender, categoryForm.level.trim())}
                                data-testid="category-form-name"
                                className="w-full bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500"
                              />
                            </div>
                            <div>
                              <label className="text-[11px] font-bold text-slate-400 block mb-1">Thể thức</label>
                              <select
                                value={categoryForm.matchType}
                                onChange={(e) => {
                                  const value = e.target.value as CategoryFormState['matchType'];
                                  setCategoryForm((prev) => ({
                                    ...prev,
                                    matchType: value,
                                    pairGender: value === 'singles' && prev.pairGender === 'mixed' ? '' : prev.pairGender,
                                  }));
                                  setCategoryFormError(null);
                                }}
                                className="w-full bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500"
                              >
                                <option value="doubles">2-2 (Đôi)</option>
                                <option value="singles">1-1 (Đơn)</option>
                              </select>
                            </div>
                            <div>
                              <label className="text-[11px] font-bold text-slate-400 block mb-1">Loại hạng mục</label>
                              <select
                                value={categoryForm.pairGender}
                                onChange={(e) => {
                                  setCategoryForm((prev) => ({ ...prev, pairGender: e.target.value as CategoryFormState['pairGender'] }));
                                  setCategoryFormError(null);
                                }}
                                className="w-full bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500"
                              >
                                {categoryTypeOptions(categoryForm.matchType).map((opt) => (
                                  <option key={opt.value || 'none'} value={opt.value}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label className="text-[11px] font-bold text-slate-400 block mb-1">Hạng / Trình Độ</label>
                              <input
                                type="text"
                                value={categoryForm.level}
                                onChange={(e) => { setCategoryForm((prev) => ({ ...prev, level: e.target.value })); setCategoryFormError(null); }}
                                placeholder="VD: A, B, Hạng 2"
                                className="w-full bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500"
                              />
                            </div>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                            <div>
                              <label className="text-[11px] font-bold text-slate-400 block mb-1">Thể thức thi đấu</label>
                              <select
                                value={categoryForm.format}
                                onChange={(e) => {
                                  setCategoryForm((prev) => ({ ...prev, format: e.target.value as CategoryFormState['format'] }));
                                  setCategoryFormError(null);
                                }}
                                className="w-full bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500"
                              >
                                <option value="group_stage_knockout">Chia bảng + Loại trực tiếp</option>
                                <option value="round_robin">Vòng tròn tính điểm</option>
                                <option value="knockout">Loại trực tiếp (Knockout)</option>
                              </select>
                            </div>
                            {categoryForm.format !== 'knockout' && (
                              <div>
                                <label className="text-[11px] font-bold text-slate-400 block mb-1">Số bảng đấu</label>
                                <select
                                  value={categoryForm.groupCount}
                                  onChange={(e) => { setCategoryForm((prev) => ({ ...prev, groupCount: Number(e.target.value) })); setCategoryFormError(null); }}
                                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500"
                                >
                                  {tournamentGroupOptions.map((count) => (
                                    <option key={count} value={count}>{count} Bảng</option>
                                  ))}
                                </select>
                              </div>
                            )}
                            {categoryForm.format !== 'round_robin' && (
                              <label className="flex items-center gap-2 text-[11px] font-semibold text-slate-300 pb-1.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={categoryForm.hasThirdPlaceMatch}
                                  onChange={(e) => setCategoryForm((prev) => ({ ...prev, hasThirdPlaceMatch: e.target.checked }))}
                                  className="w-3.5 h-3.5 accent-emerald-500 cursor-pointer"
                                />
                                Có trận tranh hạng Ba
                              </label>
                            )}
                          </div>
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => { setCategoryFormOpen(false); setEditingCategory(null); setCategoryFormError(null); }}
                              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold cursor-pointer"
                            >
                              Hủy
                            </button>
                            <button
                              type="submit"
                              disabled={categorySaving}
                              data-testid="category-form-submit"
                              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition cursor-pointer disabled:opacity-50"
                            >
                              {categorySaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                              {editingCategory ? 'Lưu hạng mục' : 'Tạo hạng mục'}
                            </button>
                          </div>
                        </form>
                      )}

                      <div className="space-y-2">
                        {tournamentCategories.map((cat) => {
                          const catGroups = (activeTourneyDetail?.groups || []).filter(
                            (g) => g.categoryId === cat.id || (g.categoryId == null && cat.id === firstCategoryId && tournamentCategories.length <= 1)
                          );
                          const catTeams = (activeTourneyDetail?.teams || []).filter(
                            (t) => t.categoryId === cat.id || (t.categoryId == null && cat.id === firstCategoryId && tournamentCategories.length <= 1)
                          );
                          const catMatches = (activeTourneyDetail?.matches || []).filter(
                            (m) => m.categoryId === cat.id || (m.categoryId == null && cat.id === firstCategoryId && tournamentCategories.length <= 1)
                          );
                          return (
                            <div
                              key={cat.id}
                              data-testid={`category-row-${cat.id}`}
                              className="rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-sm font-bold text-white break-words">{cat.name}</span>
                                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300 font-bold">
                                    {categoryMetaLabel(cat)}
                                  </span>
                                  {cat.hasThirdPlaceMatch && cat.format !== 'round_robin' && (
                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-300 font-bold">
                                      Có tranh hạng ba
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-slate-400 mt-1">
                                  {catTeams.length} đội · {catGroups.length} bảng · {catMatches.length} trận
                                  {cat.championTeam && cat.championTeam !== 'Chờ xác định' ? ` · Vô địch: ${cat.championTeam}` : ''}
                                </div>
                              </div>
                              {isClubAdmin && !isTournamentCompleted && (
                                <div className="flex items-center gap-2 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => openEditCategoryForm(cat)}
                                    data-testid={`category-edit-${cat.id}`}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-bold text-slate-200 cursor-pointer"
                                  >
                                    <Edit3 className="w-3 h-3" />
                                    Sửa
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => { setCategoryDeleteError(null); setCategoryDeleteConfirm(cat); }}
                                    disabled={tournamentCategories.length <= 1}
                                    title={tournamentCategories.length <= 1 ? 'Giải phải còn ít nhất 1 hạng mục.' : undefined}
                                    data-testid={`category-delete-${cat.id}`}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/40 text-[11px] font-bold text-rose-400 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                    Xóa
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {isClubAdmin && selectedTourneyId && (
                    <TournamentRefereePanel
                      tournamentId={selectedTourneyId}
                      onRefereesChanged={() => {
                        if (selectedTourneyId) void loadJoinedReferees(selectedTourneyId);
                      }}
                    />
                  )}
                </>
              )}
            </div>
          )}

          {activeTab === 'teams' && (
            <div className="space-y-4">
              {isClubAdmin && isTournamentCompleted && (
                <div
                  data-testid="tournament-completed-add-team-lock"
                  className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs font-semibold text-amber-300"
                >
                  Giải đấu đã kết thúc — không thể thêm đội/cặp đấu mới.
                </div>
              )}
              {isClubAdmin && !isTournamentCompleted && (
                <form
                  onSubmit={handleAddTeam}
                  noValidate
                  className="bg-slate-900/90 rounded-2xl border border-slate-800 p-5 sm:p-6 space-y-4"
                >
                  <fieldset disabled={savingAction !== null} className="space-y-4">
                  <h3 className="text-lg font-extrabold text-white flex items-center gap-2">
                    <Users className="w-5 h-5 text-emerald-400" />
                    Thêm Đội / Cặp Đấu
                  </h3>

                  {teamFormError && (
                    <p className="text-xs font-semibold text-rose-400 flex items-start gap-1.5">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{teamFormError}</span>
                    </p>
                  )}

                  {tournamentCategories.length > 0 && (
                    <div>
                      <label className="text-xs font-bold text-slate-400 block mb-1">Hạng Mục Thi Đấu *</label>
                      <select
                        value={teamFormCategory ? String(teamFormCategory.id) : ''}
                        onChange={(e) => {
                          setTeamCategoryId(e.target.value);
                          setTeamGroupId('');
                          setTeamFormError(null);
                        }}
                        data-testid="team-form-category"
                        className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                      >
                        {tournamentCategories.map((cat) => (
                          <option key={cat.id} value={cat.id}>
                            {cat.name} · {categoryMetaLabel(cat)}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-bold text-slate-400 block mb-1">Tên Đội / Cặp Đấu *</label>
                      <input
                        type="text"
                        value={teamName}
                        onChange={(e) => { setTeamName(e.target.value); setTeamFormError(null); }}
                        placeholder="VD: Cặp Song Sát Hùng - Quân"
                        className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-400 block mb-1">
                        Phân Bảng Đấu{teamFormGroups.length > 0 ? ' *' : ''}
                      </label>
                      <select
                        value={teamGroupId}
                        onChange={(e) => setTeamGroupId(e.target.value)}
                        className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                      >
                        <option value="">-- Chưa xếp bảng --</option>
                        {teamFormGroups.map((g) => (
                          <option key={g.id} value={g.id}>{g.name}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-bold text-slate-400 block mb-1">Thành Viên 1</label>
                      <select
                        value={player1Id}
                        onChange={(e) => { setPlayer1Id(e.target.value); setPlayer1GuestName(''); setTeamFormError(null); }}
                        className="w-full bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                      >
                        <option value="">-- Không chọn --</option>
                        <option value={GUEST_PLAYER}>Khách ngoài CLB (nhập tay)</option>
                        {members.map((m) => (
                          <option key={m.id} value={m.id}>{m.name}</option>
                        ))}
                      </select>
                      {player1Id === GUEST_PLAYER && (
                        <input
                          type="text"
                          value={player1GuestName}
                          onChange={(e) => { setPlayer1GuestName(e.target.value); setTeamFormError(null); }}
                          placeholder="Nhập tên VĐV khách"
                          className="mt-2 w-full bg-slate-800 border border-amber-500/60 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-400"
                        />
                      )}
                    </div>
                    {teamFormMatchesDoubles && (
                      <div>
                        <label className="text-xs font-bold text-slate-400 block mb-1">Thành Viên 2</label>
                        <select
                          value={player2Id}
                          onChange={(e) => { setPlayer2Id(e.target.value); setPlayer2GuestName(''); setTeamFormError(null); }}
                          className="w-full bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                        >
                          <option value="">-- Không chọn --</option>
                          <option value={GUEST_PLAYER}>Khách ngoài CLB (nhập tay)</option>
                          {members.map((m) => (
                            <option key={m.id} value={m.id}>{m.name}</option>
                          ))}
                        </select>
                        {player2Id === GUEST_PLAYER && (
                          <input
                            type="text"
                            value={player2GuestName}
                            onChange={(e) => { setPlayer2GuestName(e.target.value); setTeamFormError(null); }}
                            placeholder="Nhập tên VĐV khách"
                            className="mt-2 w-full bg-slate-800 border border-amber-500/60 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-400"
                          />
                        )}
                      </div>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500">
                    VĐV khách ngoài CLB không được tính vào thống kê/leaderboard của CLB.
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-bold text-slate-400 block mb-1">Trình Độ Đội</label>
                      <select
                        value={teamLevel}
                        onChange={(e) => { setTeamLevel(e.target.value); setTeamFormError(null); }}
                        className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                      >
                        <option value="">Tự suy ra từ thành viên / chưa rõ</option>
                        <option value="A">A</option>
                        <option value="B">B</option>
                        <option value="C">C</option>
                        <option value="D">D</option>
                        <option value="A-B">A-B</option>
                        <option value="A-C">A-C</option>
                        <option value="A-D">A-D</option>
                        <option value="B-C">B-C</option>
                        <option value="B-D">B-D</option>
                        <option value="C-D">C-D</option>
                      </select>
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-400 block mb-1">Giới Tính Đội</label>
                      <select
                        value={teamGender}
                        onChange={(e) => { setTeamGender(e.target.value); setTeamFormError(null); }}
                        className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                      >
                        <option value="">Tự suy ra từ thành viên / chưa rõ</option>
                        <option value="male">Nam</option>
                        <option value="female">Nữ</option>
                        <option value="other">Khác</option>
                        <option value="mixed">Đôi nam nữ</option>
                      </select>
                    </div>
                  </div>

                  <label className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/5 px-3.5 py-2.5 text-xs text-amber-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={teamPending}
                      onChange={(e) => { setTeamPending(e.target.checked); setTeamFormError(null); }}
                      className="mt-0.5 accent-amber-500"
                    />
                    <span>
                      <span className="font-bold">Đội chờ bổ sung VĐV</span> — cho phép lưu đội chỉ có tên khi chưa đủ
                      người. Đội chờ bổ sung sẽ không được xếp lịch cho đến khi cập nhật đủ VĐV.
                    </span>
                  </label>

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                    >
                      {savingAction === 'team' ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          Đang thêm...
                        </>
                      ) : (
                        '+ Thêm Đội Vào Bảng'
                      )}
                    </button>
                  </div>
                  </fieldset>
                </form>
              )}

              {isClubAdmin && !isTournamentCompleted && (
                <div className="bg-slate-900/90 rounded-2xl border border-slate-800 p-5 sm:p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-lg font-extrabold text-white flex items-center gap-2">
                      <FileSpreadsheet className="w-5 h-5 text-emerald-400" />
                      Nhập Danh Sách VĐV Hàng Loạt
                    </h3>
                    <span className="text-xs text-slate-400">
                      2 chế độ: Tự động chia bảng · Đã có sẵn bảng đấu · Có xem trước
                    </span>
                  </div>

                  {hasTournamentRoster ? (
                    <p className="text-xs text-slate-400 rounded-xl border border-slate-700 bg-slate-950/50 px-3.5 py-2.5">
                      Giải đấu đã có đội hoặc lịch thi đấu nên không thể nhập hàng loạt đè lên dữ liệu hiện có.
                      Hãy tạo giải mới nếu muốn nhập danh sách VĐV.
                    </p>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          onClick={handleDownloadImportTemplate}
                          disabled={downloadingTemplate || savingImport || previewingImport}
                          data-testid="download-import-template"
                          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 border border-slate-600 text-xs font-bold text-emerald-400 transition cursor-pointer"
                        >
                          {downloadingTemplate ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Download className="w-4 h-4" />
                          )}
                          {downloadingTemplate ? 'Đang tải file mẫu...' : 'Tải File Mẫu Chuẩn (.xlsx)'}
                        </button>
                        <span className="text-[11px] text-slate-500">
                          File mẫu gồm cột Tên VĐV, Trình độ, Giới tính, SĐT, Bảng và sheet hướng dẫn.
                        </span>
                      </div>

                      <div className="space-y-2">
                        <label className="text-xs font-bold text-slate-400 block">Chế độ nhập danh sách</label>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setImportMode('auto');
                              setImportPreview(null);
                              setImportError(null);
                            }}
                            disabled={savingImport || previewingImport}
                            data-testid="import-mode-auto"
                            className={`text-left rounded-xl border px-3.5 py-2.5 transition cursor-pointer disabled:opacity-50 ${
                              importMode === 'auto'
                                ? 'border-emerald-500 bg-emerald-500/10'
                                : 'border-slate-700 bg-slate-950/40 hover:bg-slate-800/60'
                            }`}
                          >
                            <span className="block text-xs font-extrabold text-slate-100">
                              1. Tự động chia bảng
                            </span>
                            <span className="block text-[11px] text-slate-400 mt-0.5">
                              Ghép cặp cân bằng theo trình độ &amp; giới tính rồi chia đều vào số bảng chọn bên dưới.
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setImportMode('existing');
                              setImportPreview(null);
                              setImportError(null);
                            }}
                            disabled={savingImport || previewingImport}
                            data-testid="import-mode-existing"
                            className={`text-left rounded-xl border px-3.5 py-2.5 transition cursor-pointer disabled:opacity-50 ${
                              importMode === 'existing'
                                ? 'border-emerald-500 bg-emerald-500/10'
                                : 'border-slate-700 bg-slate-950/40 hover:bg-slate-800/60'
                            }`}
                          >
                            <span className="block text-xs font-extrabold text-slate-100">
                              2. Đã có sẵn bảng đấu
                            </span>
                            <span className="block text-[11px] text-slate-400 mt-0.5">
                              Dùng cột Bảng trong file/danh sách (A, B hoặc Bảng A, Bảng B...). Hệ thống ghép cặp trong từng bảng và giữ đúng bảng đã định.
                            </span>
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
                        <div>
                          <label className="text-xs font-bold text-slate-400 block mb-1">Tải file Excel / CSV</label>
                          <label className="flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-dashed border-slate-600 text-xs font-bold text-emerald-400 cursor-pointer">
                            <Upload className="w-4 h-4" />
                            <span className="truncate">{importFileName || 'Chọn file .xlsx / .csv / .tsv'}</span>
                            <input
                              type="file"
                              accept=".xlsx,.csv,.tsv,.txt"
                              onChange={handleImportFileChange}
                              disabled={savingImport || previewingImport}
                              className="sr-only"
                            />
                          </label>
                        </div>
                        {importMode === 'auto' ? (
                          <div>
                            <label className="text-xs font-bold text-slate-400 block mb-1">Số Bảng Muốn Chia</label>
                            <select
                              value={importGroupCount}
                              onChange={(e) => {
                                setImportGroupCount(Number(e.target.value));
                                setImportPreview(null);
                                setImportError(null);
                              }}
                              disabled={savingImport || previewingImport}
                              className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                            >
                              {tournamentGroupOptions.map((count) => (
                                <option key={count} value={count}>
                                  {count} Bảng
                                </option>
                              ))}
                            </select>
                            <p className="text-[11px] text-slate-500 mt-1">
                              Tối đa {publicConfig.maxTournamentGroups} bảng theo cấu hình hệ thống
                              (VARENA_MAX_TOURNAMENT_GROUPS).
                            </p>
                          </div>
                        ) : (
                          <div>
                            <label className="text-xs font-bold text-slate-400 block mb-1">Bảng Đấu Theo Danh Sách</label>
                            <div className="rounded-lg border border-slate-700 bg-slate-950/50 px-3 py-2 text-[11px] text-slate-400 leading-relaxed">
                              {activeTourneyDetail && activeTourneyDetail.groups.length > 0
                                ? `Giải hiện có: ${activeTourneyDetail.groups.map((group) => group.name).join(', ')}.`
                                : 'Số bảng sẽ lấy theo cột Bảng trong danh sách.'}
                              {' '}Tối đa {publicConfig.maxTournamentGroups} bảng.
                            </div>
                          </div>
                        )}
                        <div className="flex items-end">
                          <button
                            type="button"
                            onClick={handlePreviewImport}
                            disabled={previewingImport || savingImport}
                            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold transition cursor-pointer"
                          >
                            {previewingImport ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <Shuffle className="w-4 h-4" />
                            )}
                            {previewingImport
                              ? 'Đang phân tích...'
                              : importMode === 'existing'
                                ? 'Xem Trước Ghép Cặp Theo Bảng'
                                : 'Xem Trước Ghép Cặp & Chia Bảng'}
                          </button>
                        </div>
                      </div>

                      <div>
                        <label className="text-xs font-bold text-slate-400 block mb-1">
                          Hoặc dán danh sách (CSV / TSV / copy từ Excel)
                        </label>
                        <textarea
                          rows={5}
                          value={importText}
                          disabled={savingImport || previewingImport || Boolean(importBase64)}
                          onChange={(e) => {
                            setImportText(e.target.value);
                            setImportFileName('');
                            setImportPreview(null);
                            setImportError(null);
                          }}
                          placeholder={'Tên VĐV,Trình độ,Giới tính,SĐT,Bảng\nNguyễn Văn A,A,Nam,0900000000,A\nTrần Thị B,C,Nữ,,B'}
                          className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-emerald-500 disabled:opacity-60"
                        />
                        <p className="text-[11px] text-slate-500 mt-1">
                          Cột bắt buộc: Tên VĐV, Trình độ (A/B/C/D), Giới tính (Nam/Nữ/Khác). Cột SĐT tùy chọn.
                          Cột Bảng bắt buộc ở chế độ “Đã có sẵn bảng đấu”, có thể để trống ở chế độ tự động.
                          {importBase64 && importFileName
                            ? ` Đang dùng file Excel: ${importFileName}.`
                            : ''}
                        </p>
                      </div>

                      {importError && (
                        <p className="text-xs font-semibold text-rose-400 flex items-start gap-1.5">
                          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                          <span>{importError}</span>
                        </p>
                      )}

                      {importPreview && (
                        <div className="space-y-4 rounded-xl border border-emerald-500/30 bg-emerald-950/10 p-4">
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                            {[
                              ['Tổng VĐV', importPreview.totalPlayers],
                              ['Số đội ghép', importPreview.teamCount],
                              ['Đội chờ bổ sung', importPreview.pendingTeamCount],
                              ['Số bảng', importPreview.groups.length],
                            ].map(([label, value]) => (
                              <div key={label} className="rounded-lg bg-slate-950/70 border border-slate-800 px-3 py-2">
                                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{label}</div>
                                <div className="mt-0.5 font-black text-slate-100">{value}</div>
                              </div>
                            ))}
                          </div>

                          <div className="flex flex-wrap gap-2 text-[11px]">
                            {(['A', 'B', 'C', 'D'] as const).map((level) => (
                              <span key={level} className="px-2 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300">
                                Trình độ {level}: {importPreview.levelSummary?.[level] ?? 0}
                              </span>
                            ))}
                            <span className="px-2 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300">
                              Nam: {importPreview.genderSummary?.male ?? 0}
                            </span>
                            <span className="px-2 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300">
                              Nữ: {importPreview.genderSummary?.female ?? 0}
                            </span>
                            <span className="px-2 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300">
                              Khác: {importPreview.genderSummary?.other ?? 0}
                            </span>
                          </div>

                          {importPreview.warnings.length > 0 && (
                            <ul className="text-xs text-amber-300 space-y-1">
                              {importPreview.warnings.map((warning, idx) => (
                                <li key={idx} className="flex items-start gap-1.5">
                                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                                  <span>{warning}</span>
                                </li>
                              ))}
                            </ul>
                          )}

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            {importPreview.groups.map((group, groupIndex) => (
                              <div key={groupIndex} className="rounded-xl border border-slate-700 bg-slate-900 overflow-hidden">
                                <div className="flex items-center gap-2 px-3 py-2 bg-slate-800/70 border-b border-slate-700">
                                  <input
                                    type="text"
                                    value={group.name}
                                    disabled={savingImport}
                                    onChange={(e) => renamePreviewGroup(groupIndex, e.target.value)}
                                    className="flex-1 min-w-0 bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs font-bold text-white focus:outline-none focus:border-emerald-500"
                                  />
                                  <span className="text-[11px] text-slate-400 shrink-0">{group.teams.length} đội</span>
                                  {importPreview.groups.length > 1 && group.teams.length === 0 && (
                                    <button
                                      type="button"
                                      onClick={() => removePreviewGroup(groupIndex)}
                                      className="p-1 rounded text-slate-400 hover:text-rose-400 cursor-pointer"
                                      title="Xóa bảng trống"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                                {group.teams.length === 0 ? (
                                  <div className="px-3 py-4 text-center text-xs text-slate-500">Bảng trống</div>
                                ) : (
                                  <ul className="divide-y divide-slate-800">
                                    {group.teams.map((team, teamIndex) => (
                                      <li key={`${team.name}-${teamIndex}`} className="px-3 py-2 flex items-center gap-2 text-xs">
                                        <div className="min-w-0 flex-1">
                                          <div className="flex items-center gap-1.5">
                                            <span className="font-semibold text-slate-100 truncate">{team.name}</span>
                                            {team.isPending && (
                                              <span className="shrink-0 px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[10px] font-bold">
                                                Chờ bổ sung
                                              </span>
                                            )}
                                          </div>
                                          <div className="text-[11px] text-slate-400">
                                            {teamMetaLabel(team)}
                                            {typeof team.strength === 'number' ? ` · Lực ${team.strength}` : ''}
                                          </div>
                                        </div>
                                        <select
                                          value={groupIndex}
                                          disabled={savingImport}
                                          onChange={(e) =>
                                            movePreviewTeam(groupIndex, teamIndex, Number(e.target.value))
                                          }
                                          className="bg-slate-800 border border-slate-700 rounded px-1.5 py-1 text-[11px] text-slate-200 focus:outline-none focus:border-emerald-500"
                                          title="Chuyển sang bảng khác"
                                        >
                                          {importPreview.groups.map((targetGroup, targetIndex) => (
                                            <option key={targetIndex} value={targetIndex}>
                                              {targetGroup.name || `Bảng ${targetIndex + 1}`}
                                            </option>
                                          ))}
                                        </select>
                                        <button
                                          type="button"
                                          disabled={savingImport}
                                          onClick={() => removePreviewTeam(groupIndex, teamIndex)}
                                          className="p-1 rounded text-slate-400 hover:text-rose-400 cursor-pointer"
                                          title="Bỏ đội khỏi bản xem trước"
                                        >
                                          <X className="w-3.5 h-3.5" />
                                        </button>
                                      </li>
                                    ))}
                                  </ul>
                                )}
                              </div>
                            ))}
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <button
                              type="button"
                              onClick={addPreviewGroup}
                              disabled={importPreview.groups.length >= importPreview.maxGroups || savingImport}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 border border-slate-700 text-xs font-bold text-emerald-400 cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              Thêm bảng (tối đa {importPreview.maxGroups})
                            </button>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setImportPreview(null);
                                  setImportError(null);
                                }}
                                disabled={savingImport}
                                className="px-3 py-1.5 rounded-lg bg-slate-800 text-slate-300 text-xs font-bold hover:bg-slate-700 cursor-pointer"
                              >
                                Hủy xem trước
                              </button>
                              <button
                                type="button"
                                onClick={handleSaveImport}
                                disabled={savingImport || importTotalTeams === 0}
                                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold transition cursor-pointer"
                              >
                                {savingImport ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                )}
                                {savingImport ? 'Đang lưu...' : `Lưu ${importTotalTeams} Đội Vào Giải`}
                              </button>
                            </div>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {scopedGroups.map((group) => {
                  const groupTeams = scopedTeams.filter((t) => t.groupId === group.id);
                  return (
                    <div key={group.id} className="bg-slate-900/90 rounded-2xl border border-slate-800 overflow-hidden">
                      <div className="bg-slate-800/80 px-4 py-2.5 border-b border-slate-700/80 flex items-center justify-between gap-2">
                        <span className="font-extrabold text-white text-sm flex items-center gap-2 min-w-0">
                          <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
                          <span className="truncate">{group.name}</span>
                          {tournamentCategories.length > 1 && (
                            <span className="shrink-0 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[10px] font-bold">
                              {categoryNameFor(group.categoryId)}
                            </span>
                          )}
                        </span>
                        <span className="text-xs text-slate-400 shrink-0">{groupTeams.length} đội</span>
                      </div>
                      {groupTeams.length === 0 ? (
                        <div className="px-4 py-5 text-center text-xs text-slate-500">Chưa có đội trong bảng này.</div>
                      ) : (
                        <ul className="divide-y divide-slate-800/80">
                          {groupTeams.map((team) => {
                            const player1 = members.find((m) => m.id === team.player1Id)?.name || team.player1Name;
                            const player2 = members.find((m) => m.id === team.player2Id)?.name || team.player2Name;
                            return (
                              <li key={team.id} className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
                                <span className="min-w-0 flex items-center gap-1.5">
                                  <span className="font-semibold text-slate-100 truncate">{team.name}</span>
                                  {team.isPending && (
                                    <span className="shrink-0 px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[10px] font-bold">
                                      Chờ bổ sung
                                    </span>
                                  )}
                                  {teamMetaLabel(team) && (
                                    <span className="shrink-0 text-[10px] text-slate-400">{teamMetaLabel(team)}</span>
                                  )}
                                </span>
                                <span className="flex items-center gap-2 shrink-0 max-w-[55%]">
                                  <span className="text-slate-500 truncate text-right">
                                    {[player1, player2].filter(Boolean).join(' & ') || '—'}
                                  </span>
                                  {isClubAdmin && !isTournamentCompleted && (
                                    <span className="flex items-center gap-1 shrink-0">
                                      <button
                                        type="button"
                                        onClick={() => openEditTeamModal(team)}
                                        disabled={savingAction !== null}
                                        data-testid={`team-edit-${team.id}`}
                                        title="Sửa đội / cặp đấu"
                                        className="p-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-emerald-400 disabled:opacity-50 cursor-pointer"
                                      >
                                        <Edit3 className="w-3 h-3" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => openDeleteTeamConfirm(team)}
                                        disabled={savingAction !== null}
                                        data-testid={`team-delete-${team.id}`}
                                        title="Xóa đội / cặp đấu"
                                        className="p-1 rounded-md bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/40 text-rose-400 disabled:opacity-50 cursor-pointer"
                                      >
                                        <Trash2 className="w-3 h-3" />
                                      </button>
                                    </span>
                                  )}
                                </span>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  );
                })}

                {scopedTeams.filter((t) => !t.groupId).length > 0 && (
                  <div className="bg-slate-900/90 rounded-2xl border border-slate-800 overflow-hidden">
                    <div className="bg-slate-800/80 px-4 py-2.5 border-b border-slate-700/80 flex items-center justify-between">
                      <span className="font-extrabold text-white text-sm flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full bg-amber-400" />
                        Chưa phân bảng
                      </span>
                      <span className="text-xs text-slate-400">
                        {scopedTeams.filter((t) => !t.groupId).length} đội
                      </span>
                    </div>
                    <ul className="divide-y divide-slate-800/80">
                      {scopedTeams.filter((t) => !t.groupId).map((team) => (
                        <li key={team.id} className="px-4 py-2.5 text-xs font-semibold text-slate-100 flex items-center justify-between gap-2">
                          <span className="min-w-0 flex items-center gap-1.5">
                            <span className="truncate">{team.name}</span>
                            {tournamentCategories.length > 1 && (
                              <span className="shrink-0 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[10px] font-bold">
                                {categoryNameFor(team.categoryId)}
                              </span>
                            )}
                            {team.isPending && (
                              <span className="shrink-0 px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[10px] font-bold">
                                Chờ bổ sung
                              </span>
                            )}
                            {teamMetaLabel(team) && (
                              <span className="shrink-0 text-[10px] text-slate-400 font-normal">{teamMetaLabel(team)}</span>
                            )}
                          </span>
                          {isClubAdmin && !isTournamentCompleted && (
                            <span className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => openEditTeamModal(team)}
                                disabled={savingAction !== null}
                                data-testid={`team-edit-${team.id}`}
                                title="Sửa đội / cặp đấu"
                                className="p-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-emerald-400 disabled:opacity-50 cursor-pointer"
                              >
                                <Edit3 className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => openDeleteTeamConfirm(team)}
                                disabled={savingAction !== null}
                                data-testid={`team-delete-${team.id}`}
                                title="Xóa đội / cặp đấu"
                                className="p-1 rounded-md bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/40 text-rose-400 disabled:opacity-50 cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setActiveTab('schedule')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-emerald-400 transition cursor-pointer"
                >
                  Tiếp: Lịch Thi Đấu →
                </button>
              </div>
            </div>
          )}

          {activeTab === 'courts' && activeClub && canViewCourtsTab && (
            <TournamentCourtBoard
              clubId={activeClub.id}
              tournamentName={activeTourneyDetail.tournament.name}
              courts={tournamentCourts}
              matches={activeTourneyDetail.matches}
              teams={activeTourneyDetail.teams}
              referees={joinedReferees}
              refereeListError={refereeListError}
              isClubAdmin={isClubAdmin}
              isTournamentStarted={isTournamentStarted}
              isTournamentCompleted={isTournamentCompleted}
              liveByMatchId={liveByMatchId}
              startingLiveMatchId={startingLiveMatchId}
              liveActionError={liveActionError}
              savingMatchId={savingCourtMatchId}
              assigningRefereeMatchId={assigningRefereeMatchId}
              refereeAssignError={refereeAssignError}
              onSaveAssignment={handleSaveCourtAssignment}
              onUnassignCourt={handleUnassignMatchCourt}
              onAssignReferee={handleAssignMatchReferee}
              onStartLive={handleStartTournamentLive}
              onEditMatch={openEditMatchModal}
              onClearLiveError={clearLiveErrorForMatch}
              onConfigureCourts={openEditTournament}
              onGoToSchedule={() => setActiveTab('schedule')}
              categoryNameFor={tournamentCategories.length > 1 ? categoryNameFor : undefined}
            />
          )}

          {activeTab === 'live' && activeClub && (
            <TournamentLiveBoard
              clubId={activeClub.id}
              tournamentName={activeTourneyDetail.tournament.name}
              tournamentStatus={tournamentStatus}
              courts={tournamentCourts}
              matches={activeTourneyDetail.matches}
              teams={activeTourneyDetail.teams}
              liveByMatchId={liveByMatchId}
              isClubAdmin={isClubAdmin}
            />
          )}

          {activeTab === 'schedule' && (
            <>
              {isClubAdmin && (
                isTournamentCompleted ? (
                  <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs font-semibold text-amber-300">
                    Giải đấu đã kết thúc — chỉ có thể sửa tỉ số trận đấu. Không thể thêm trận hoặc xếp lịch mới.
                  </div>
                ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="rounded-2xl border border-emerald-500/30 bg-emerald-950/20 p-5 space-y-2">
                      <h3 className="text-base font-extrabold text-white flex items-center gap-2">
                        <Sparkles className="w-5 h-5 text-emerald-400" />
                        Hệ Thống Xếp Trận
                      </h3>
                      <p className="text-xs text-slate-400">
                        Tự xếp trận theo thể thức, số đội và số bảng: vòng bảng đá vòng tròn, đồng thời tạo sẵn sơ đồ loại trực tiếp đến trận chung kết (đội được điền tự động hoặc xếp tay tùy thiết lập giải).
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {activeCategory
                          ? `Hạng mục đang chọn: ${activeCategory.name} · ${categoryMetaLabel(activeCategory)}. `
                          : `Đang xếp cho tất cả ${tournamentCategories.length} hạng mục. `}
                        Có {eligibleTeams.length} đội hợp lệ để xếp lịch.
                        {pendingTeams.length > 0
                          ? ` ${pendingTeams.length} đội chờ bổ sung sẽ không được xếp lịch.`
                          : ''}
                        {scheduleTrackFormat === 'group_stage_knockout' &&
                        scopedGroups.length > 0
                          ? ` Vòng loại trực tiếp kế tiếp: ${nextKnockoutLabel}.`
                          : ''}
                        {scheduleTrackFormat === 'group_stage_knockout'
                          ? scheduleAutoAdvance === false
                            ? ' Tự động xếp vòng sau: Tắt (xếp cặp thủ công).'
                            : ' Tự động xếp vòng sau: Bật (Nhất bảng gặp Nhì bảng).'
                          : ''}
                      </p>
                      <button
                        type="button"
                        onClick={handleAutoSchedule}
                        disabled={scheduling || eligibleTeams.length < 2}
                        className="w-full mt-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-black transition cursor-pointer"
                      >
                        {scheduling ? 'Đang xếp trận...' : 'Xếp Trận Tự Động'}
                      </button>
                    </div>

                    <div className="rounded-2xl border border-slate-700 bg-slate-900/90 p-5 space-y-2">
                      <h3 className="text-base font-extrabold text-white flex items-center gap-2">
                        <Edit3 className="w-5 h-5 text-amber-400" />
                        Tự Tạo Trận
                      </h3>
                      <p className="text-xs text-slate-400">
                        Chủ động chọn vòng đấu, bảng và cặp đội đối đầu. Phù hợp khi cần xếp tay trận {nextKnockoutLabel.toLowerCase()}, chung kết hoặc trận bù.
                      </p>
                      <button
                        type="button"
                        onClick={openManualMatch}
                        disabled={eligibleTeams.length < 2}
                        className="w-full mt-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 disabled:cursor-not-allowed border border-slate-700 text-emerald-400 text-xs font-black transition cursor-pointer"
                      >
                        + Tạo Trận Thủ Công
                      </button>
                    </div>
                  </div>

                  {scheduleMessage && (
                    <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-xs font-semibold text-emerald-300">
                      {scheduleMessage}
                    </div>
                  )}
                </div>
                )
              )}
            </>
          )}

          {activeTab === 'standings' && (
            <div className="space-y-8" data-testid="tournament-standings">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <h3 className="text-xl font-extrabold text-white flex items-center gap-2">
                  <Users className="w-5 h-5 text-emerald-400" />
                  Bảng Xếp Hạng Các Bảng Đấu (Group Stage Standings)
                </h3>
                <span className="inline-flex items-center gap-1.5 self-start sm:self-auto px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-[11px] font-semibold text-slate-300">
                  <Trophy className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  Thắng 3 điểm — Thua 0 điểm — Chỉ tính trận vòng bảng · Xếp theo Điểm → Hiệu số → Đối đầu
                </span>
              </div>

              {standingsCategories.length === 0 && (
                <div className="text-xs text-slate-500">Giải chưa có hạng mục thi đấu.</div>
              )}

              {standingsCategories.map((cat) => {
                const catGroups = activeTourneyDetail.groups.filter(
                  (g) =>
                    g.categoryId === cat.id ||
                    (g.categoryId == null && cat.id === firstCategoryId)
                );
                const catTeams = activeTourneyDetail.teams.filter(
                  (t) =>
                    t.categoryId === cat.id ||
                    (t.categoryId == null && cat.id === firstCategoryId)
                );
                const catMatches = activeTourneyDetail.matches.filter(
                  (m) =>
                    m.categoryId === cat.id ||
                    (m.categoryId == null && cat.id === firstCategoryId)
                );
                const catTournament: Tournament = {
                  ...activeTourneyDetail.tournament,
                  format: cat.format,
                  matchType: cat.matchType,
                  championTeam: cat.championTeam,
                  runnerUpTeam: cat.runnerUpTeam,
                  thirdPlaceTeam: cat.thirdPlaceTeam,
                  hasThirdPlaceMatch: cat.hasThirdPlaceMatch,
                  categories: [cat],
                };
                return (
                  <div
                    key={cat.id}
                    className="space-y-5"
                    data-testid={`standings-category-${cat.id}`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-base font-extrabold text-white">{cat.name}</span>
                      <span className="text-[11px] font-semibold text-slate-400">
                        {categoryMetaLabel(cat)}
                      </span>
                      <span className="text-[11px] font-semibold text-slate-500">
                        {catTeams.length} đội · {catGroups.length} bảng · {catMatches.length} trận
                      </span>
                      {cat.championTeam && cat.championTeam !== 'Chờ xác định' && (
                        <span className="px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-[11px] font-bold text-amber-300">
                          🏆 Vô địch: {cat.championTeam}
                        </span>
                      )}
                      {isPodiumNameSet(cat.runnerUpTeam) && (
                        <span className="px-2 py-0.5 rounded-full bg-slate-500/15 border border-slate-500/30 text-[11px] font-bold text-slate-300">
                          🥈 Á quân: {cat.runnerUpTeam}
                        </span>
                      )}
                      {isPodiumNameSet(cat.thirdPlaceTeam) && (
                        <span className="px-2 py-0.5 rounded-full bg-orange-500/15 border border-orange-500/30 text-[11px] font-bold text-orange-300">
                          🥉 {cat.hasThirdPlaceMatch ? 'Hạng ba' : 'Đồng hạng ba'}: {cat.thirdPlaceTeam}
                        </span>
                      )}
                    </div>

                    <KnockoutBracket
                      tournament={catTournament}
                      groups={catGroups}
                      teams={catTeams}
                      matches={catMatches}
                      isClubAdmin={isClubAdmin}
                      onRecordMatch={openRecordMatchModal}
                      onCreateMatch={(draft) => openCreateBracketMatchModal(draft, cat.id)}
                    />

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                      {catGroups.map((group) => {
                        const groupTeams = sortGroupStandings(
                          catTeams.filter((t) => t.groupId === group.id),
                          catMatches
                        );
                        const groupMatches = catMatches.filter(
                          (m) => m.stage === 'group' && m.groupId === group.id
                        );
                        const groupStageComplete =
                          groupMatches.length > 0 && groupMatches.every((m) => m.status === 'completed');
                        const showAdvancing =
                          cat.format === 'group_stage_knockout' &&
                          groupStageComplete &&
                          groupTeams.length >= 2;
                        const advancingLabel =
                          catGroups.length >= 4
                            ? 'Vào Tứ Kết'
                            : catGroups.length === 2
                              ? 'Vào Bán Kết'
                              : 'Vào Chung Kết';

                        return (
                          <div key={group.id} className="bg-slate-900/90 rounded-2xl border border-slate-800 overflow-hidden shadow-xl">
                            <div className="bg-slate-800/80 px-5 py-3 border-b border-slate-700/80 flex items-center justify-between">
                              <span className="font-extrabold text-white text-base flex items-center gap-2">
                                <span className="w-2.5 h-2.5 rounded-full bg-emerald-400"></span>
                                {group.name}
                              </span>
                              <span className="text-xs text-slate-400">
                                {groupTeams.length} đội tham gia
                              </span>
                            </div>

                            <div className="overflow-x-auto">
                              <table className="w-full text-left text-xs">
                                <thead className="bg-slate-900 text-slate-400 font-bold uppercase tracking-wider text-[11px] border-b border-slate-800">
                                  <tr>
                                    <th className="py-2.5 px-2.5 text-center">Hạng</th>
                                    <th className="py-2.5 px-2.5">Cặp Đấu / Đội</th>
                                    <th className="py-2.5 px-2 text-center">Trận</th>
                                    <th className="py-2.5 px-2 text-center text-emerald-400">T</th>
                                    <th className="py-2.5 px-2 text-center text-rose-400">B</th>
                                    <th className="py-2.5 px-2 text-center text-cyan-400">Hiệu số</th>
                                    <th className="py-2.5 px-2.5 text-center text-amber-400 font-extrabold">Điểm</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-800/80">
                                  {groupTeams.length === 0 ? (
                                    <tr>
                                      <td colSpan={7} className="py-6 text-center text-slate-500">
                                        Chưa có đội nào trong bảng này.
                                      </td>
                                    </tr>
                                  ) : (
                                    groupTeams.map((team, idx) => {
                                      const diff = team.pointDifference ?? 0;
                                      const isAdvancing = showAdvancing && idx < 2;
                                      return (
                                        <tr
                                          key={team.id}
                                          className={`transition ${
                                            isAdvancing ? 'bg-emerald-500/5 hover:bg-emerald-500/10' : 'hover:bg-slate-800/40'
                                          }`}
                                        >
                                          <td className="py-3 px-2.5 text-center font-bold">
                                            {idx === 0 ? (
                                              <span className="w-6 h-6 rounded-full bg-amber-500/20 text-amber-400 inline-flex items-center justify-center font-black">
                                                1
                                              </span>
                                            ) : idx === 1 ? (
                                              <span className="w-6 h-6 rounded-full bg-slate-400/20 text-slate-300 inline-flex items-center justify-center font-black">
                                                2
                                              </span>
                                            ) : (
                                              <span className="text-slate-500">{idx + 1}</span>
                                            )}
                                          </td>
                                          <td className="py-3 px-2.5 font-semibold text-slate-100">
                                            <span className="flex items-center gap-1.5 flex-wrap">
                                              <span>{team.name}</span>
                                              {isAdvancing && (
                                                <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[10px] font-bold">
                                                  {advancingLabel}
                                                </span>
                                              )}
                                              {team.isPending && (
                                                <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[10px] font-bold">
                                                  Chờ bổ sung
                                                </span>
                                              )}
                                              {teamMetaLabel(team) && (
                                                <span className="text-[10px] text-slate-400 font-normal">{teamMetaLabel(team)}</span>
                                              )}
                                            </span>
                                          </td>
                                          <td className="py-3 px-2 text-center text-slate-300">{team.matchesPlayed}</td>
                                          <td className="py-3 px-2 text-center font-bold text-emerald-400">{team.matchesWon}</td>
                                          <td className="py-3 px-2 text-center font-bold text-rose-400">{team.matchesLost}</td>
                                          <td
                                            className={`py-3 px-2 text-center font-bold font-mono ${
                                              diff > 0 ? 'text-emerald-400' : diff < 0 ? 'text-rose-400' : 'text-slate-400'
                                            }`}
                                          >
                                            {diff > 0 ? `+${diff}` : diff}
                                          </td>
                                          <td className="py-3 px-2.5 text-center font-black text-amber-400 text-sm">
                                            {team.points}
                                          </td>
                                        </tr>
                                      );
                                    })
                                  )}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        );
                      })}
                      {catGroups.length === 0 && (
                        <div className="text-xs text-slate-500">
                          Hạng mục này chưa có bảng đấu (thể thức loại trực tiếp hoặc chưa xếp bảng).
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {activeTab === 'schedule' && (
          <>
          {/* Tournament Matches Schedule & Quick Result Updater */}
          <div className="bg-slate-900/90 rounded-2xl border border-slate-800 p-6 shadow-xl space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-xl font-extrabold text-white flex items-center gap-2">
                <Calendar className="w-5 h-5 text-amber-400" />
                Lịch Thi Đấu & Kết Quả Giải Đấu
              </h3>
              <div className="flex items-center gap-3">
                <span className="text-xs text-slate-400 font-mono tabular-nums">
                  {scopedMatches.length} trận đấu
                </span>
                {isClubAdmin && !isTournamentCompleted && (
                  <button
                    type="button"
                    disabled={eligibleTeams.length < 2}
                    onClick={() =>
                      openCreateBracketMatchModal(
                        {
                          stage: 'group',
                          roundName: 'Vòng Bảng',
                          orderIndex: scopedMatches.length + 1,
                        },
                        activeCategory?.id ?? null
                      )
                    }
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 disabled:cursor-not-allowed border border-slate-700 text-xs font-bold text-emerald-400 transition cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Xếp Cặp Trận</span>
                  </button>
                )}
              </div>
            </div>

            {scheduleConflicts.length > 0 && (
              <div
                className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 space-y-1.5"
                data-testid="schedule-conflict-warnings"
              >
                <div className="text-xs font-extrabold text-rose-300 flex items-center gap-1.5">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  Cảnh báo trùng lịch ({scheduleConflicts.length}) — kiểm tra trên tất cả hạng mục
                </div>
                <ul className="space-y-1 text-[11px] font-semibold text-rose-200">
                  {scheduleConflicts.map((conflict, idx) => (
                    <li key={idx} className="flex items-start gap-1.5">
                      <span className="shrink-0">•</span>
                      <span>{conflict.message}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {tournamentCategories.length > 1 && (
              <div
                className="rounded-xl border border-slate-800 bg-slate-950/50 p-4 space-y-3"
                data-testid="tournament-overview-by-court"
              >
                <div className="text-xs font-extrabold uppercase tracking-wider text-slate-300">
                  Tổng Quan Lịch Theo Sân (tất cả hạng mục)
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {courtOverview.map(({ court, matches: courtMatches }) => (
                    <div
                      key={court.id}
                      className="rounded-lg border border-slate-800 bg-slate-900/80 p-3 space-y-1.5"
                      data-testid={`court-overview-${court.id}`}
                    >
                      <div className="text-xs font-bold text-sky-300 flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5" />
                        {court.name}
                        <span className="text-slate-500 font-normal">· {courtMatches.length} trận</span>
                      </div>
                      {courtMatches.length === 0 ? (
                        <div className="text-[11px] text-slate-500">Chưa xếp trận.</div>
                      ) : (
                        <ul className="space-y-1">
                          {courtMatches.map((cm) => {
                            const ct1 =
                              activeTourneyDetail.teams.find((t) => t.id === cm.team1Id)?.name ||
                              'Chờ xác định';
                            const ct2 =
                              activeTourneyDetail.teams.find((t) => t.id === cm.team2Id)?.name ||
                              'Chờ xác định';
                            return (
                              <li key={cm.id} className="text-[11px] text-slate-300 flex items-start gap-2">
                                <span className="font-mono text-slate-400 shrink-0 w-10">
                                  {toTimeInputValue(cm.scheduledAt) || '--:--'}
                                </span>
                                <span className="shrink-0 px-1.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[10px] font-bold">
                                  {categoryNameFor(cm.categoryId)}
                                </span>
                                <span className="min-w-0 break-words">
                                  {ct1} vs {ct2}
                                  <span className="text-slate-500">
                                    {' '}· {cm.roundName}
                                    {cm.status === 'completed' ? ` · ${cm.score || 'Xong'}` : ''}
                                  </span>
                                </span>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  ))}
                  {tournamentCourts.length === 0 && (
                    <div className="text-[11px] text-slate-500">Giải chưa cấu hình sân thi đấu.</div>
                  )}
                </div>
                {unscheduledMatches.length > 0 && (
                  <div className="text-[11px] text-slate-400">
                    {unscheduledMatches.length} trận chưa xếp sân (
                    {unscheduledMatches
                      .map((m) => `${categoryNameFor(m.categoryId)}: ${m.roundName}`)
                      .slice(0, 6)
                      .join('; ')}
                    {unscheduledMatches.length > 6 ? '…' : ''}).
                  </div>
                )}
              </div>
            )}

            {isClubAdmin && isTournamentScheduled && (
              <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs font-semibold text-amber-300">
                Giải đấu chưa bắt đầu. Admin vẫn có thể xếp trận vào sân, phân công trọng tài và đặt giờ dự kiến;
                nhập kết quả và nút bắt đầu trận sẽ khả dụng sau khi bấm &apos;Bắt Đầu Giải&apos;.
              </div>
            )}
            {isClubAdmin && isTournamentCompleted && (
              <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs font-semibold text-amber-300">
                Giải đấu đã kết thúc — chỉ có thể sửa tỉ số trận đấu, không thể thêm trận hoặc xếp lịch mới.
              </div>
            )}
            {isClubAdmin && refereeListError && (
              <div
                className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs font-semibold text-rose-300 flex items-start gap-2"
                data-testid="tournament-referee-list-error"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span className="break-words">{refereeListError}</span>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {scopedMatches.map((m) => {
                const team1 = activeTourneyDetail.teams.find(t => t.id === m.team1Id);
                const team2 = activeTourneyDetail.teams.find(t => t.id === m.team2Id);
                const isCompleted = m.status === 'completed';
                const live = liveByMatchId[m.id] || null;
                const liveScores = live
                  ? (live.state?.periods?.[live.state.currentPeriod] || [live.score.team1, live.score.team2])
                  : null;
                const livePeriods = live?.state?.periods || [];
                const canStartLive = Boolean(
                  isClubAdmin &&
                  isTournamentStarted &&
                  !isTournamentCompleted &&
                  !isCompleted &&
                  !live &&
                  m.team1Id &&
                  m.team2Id
                );
                const liveStartTitle = !isTournamentStarted
                  ? "Giải đấu chưa bắt đầu. Vui lòng bấm 'Bắt Đầu Giải' trước khi bắt đầu trận."
                  : !m.team1Id || !m.team2Id
                    ? 'Trận đấu chưa đủ hai đội để bắt đầu.'
                    : undefined;

                return (
                  <div
                    key={m.id}
                    data-testid={`tournament-match-card-${m.id}`}
                    className={`p-4 rounded-xl bg-slate-900 border transition space-y-3 ${
                      live ? 'border-rose-500/50 shadow-lg shadow-rose-500/10' : 'border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs text-slate-400 gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-bold text-emerald-400 truncate">{m.roundName}</span>
                        {tournamentCategories.length > 1 && (
                          <span className="shrink-0 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[10px] font-bold">
                            {categoryNameFor(m.categoryId)}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 flex-wrap justify-end">
                        {m.courtName && (
                          <span
                            className="inline-flex items-center gap-1 rounded-md border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-bold text-sky-300"
                            data-testid={`tournament-match-court-${m.id}`}
                          >
                            <MapPin className="w-3 h-3" />
                            {m.courtName}
                          </span>
                        )}
                        {m.scheduledAt && (
                          <span className="text-slate-400 font-mono inline-flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            {formatMatchTimeDisplay(m.scheduledAt)}
                          </span>
                        )}
                        {live ? (
                          <span
                            data-testid={`tournament-live-badge-${m.id}`}
                            className="px-2 py-0.5 rounded text-[10px] font-black bg-rose-500/20 text-rose-300 border border-rose-500/40 inline-flex items-center gap-1 animate-pulse"
                          >
                            <Radio className="w-3 h-3" />
                            ĐANG THI ĐẤU
                          </span>
                        ) : (
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            isCompleted ? 'bg-emerald-500/20 text-emerald-400' : 'bg-amber-500/20 text-amber-400'
                          }`}>
                            {isCompleted ? 'Đã có kết quả' : 'Chưa đấu'}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-3">
                      <div className="space-y-1 flex-1 min-w-0">
                        <div className={`font-semibold text-sm truncate ${!team1 ? 'text-slate-500 italic' : live ? 'text-white' : (m.winnerTeamId === m.team1Id ? 'text-emerald-400 font-bold' : 'text-slate-200')}`}>
                          {team1 ? team1.name : 'Chờ xác định'}
                        </div>
                        <div className={`font-semibold text-sm truncate ${!team2 ? 'text-slate-500 italic' : live ? 'text-white' : (m.winnerTeamId === m.team2Id ? 'text-emerald-400 font-bold' : 'text-slate-200')}`}>
                          {team2 ? team2.name : 'Chờ xác định'}
                        </div>
                      </div>

                      <div className="text-right shrink-0 space-y-2">
                        {live ? (
                          <div className="space-y-1" data-testid={`tournament-live-score-${m.id}`}>
                            <div className="inline-flex items-center gap-2 bg-slate-950 border border-rose-500/40 rounded-lg px-3 py-1.5 font-mono font-black text-base text-white">
                              <span className="text-emerald-300">{liveScores ? liveScores[0] : 0}</span>
                              <span className="text-slate-600">-</span>
                              <span className="text-cyan-300">{liveScores ? liveScores[1] : 0}</span>
                            </div>
                            <div className="text-[10px] text-slate-500 font-semibold">
                              {live.rules?.label || formatStateScore(live.state)}
                            </div>
                          </div>
                        ) : isCompleted ? (
                          <>
                            <div className="bg-slate-800 px-3 py-1.5 rounded-lg border border-slate-700 font-mono font-bold text-sm text-white">
                              {m.score}
                            </div>
                            {isClubAdmin && (
                              <button
                                type="button"
                                disabled={savingAction !== null}
                                onClick={() => openRecordMatchModal(m)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-bold text-emerald-400 disabled:opacity-50 cursor-pointer"
                              >
                                <Edit3 className="w-3 h-3" />
                                <span>Sửa Kết Quả</span>
                              </button>
                            )}
                          </>
                        ) : (
                          <div className="space-y-1.5">
                            <span className="text-xs text-slate-500 font-semibold block">Chờ đấu</span>
                            {isClubAdmin && !isTournamentCompleted && (
                              <button
                                type="button"
                                disabled={savingAction !== null || !m.team1Id || !m.team2Id}
                                title={
                                  !m.team1Id || !m.team2Id
                                    ? 'Trận đấu chưa đủ hai đội để nhập tỉ số.'
                                    : !isTournamentStarted
                                      ? "Giải đấu chưa bắt đầu. Vui lòng bấm 'Bắt Đầu Giải' trước khi nhập kết quả."
                                      : 'Nhập tỉ số trực tiếp cho trận này'
                                }
                                onClick={() => openManualScoreModal(m)}
                                data-testid={`tournament-enter-score-${m.id}`}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-[11px] font-bold text-emerald-300 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                              >
                                <Edit3 className="w-3 h-3" />
                                <span>Nhập Tỉ Số</span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    {isClubAdmin && (
                      <div
                        className="space-y-1.5 pt-2 border-t border-slate-800/80"
                        data-testid={`tournament-match-referee-${m.id}`}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 inline-flex items-center gap-1 shrink-0">
                            <ShieldCheck className="w-3.5 h-3.5 text-sky-400" />
                            Trọng tài
                          </span>
                          {isTournamentCompleted ? (
                            <span
                              className="text-xs font-semibold text-slate-200"
                              data-testid={`tournament-match-referee-name-${m.id}`}
                            >
                              {m.assignedRefereeName || 'Chưa phân công'}
                            </span>
                          ) : (
                            <>
                              <select
                                value={m.assignedRefereeId ? String(m.assignedRefereeId) : ''}
                                disabled={savingAction !== null || assigningRefereeMatchId !== null}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  void handleAssignMatchReferee(m, raw ? Number(raw) : null);
                                }}
                                data-testid={`tournament-assign-referee-${m.id}`}
                                className="h-8 min-w-[160px] max-w-[240px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2 text-xs font-semibold text-white focus:outline-none focus:border-sky-500 disabled:opacity-50 cursor-pointer"
                              >
                                <option value="">Chưa phân công</option>
                                {m.assignedRefereeId &&
                                  m.assignedRefereeName &&
                                  !joinedReferees.some((r) => r.refereeId === m.assignedRefereeId) && (
                                    <option value={m.assignedRefereeId}>
                                      {m.assignedRefereeName}
                                    </option>
                                  )}
                                {joinedReferees.map((referee) => (
                                  <option key={referee.refereeId} value={referee.refereeId}>
                                    {referee.fullName}
                                  </option>
                                ))}
                              </select>
                              {assigningRefereeMatchId === m.id && (
                                <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-400" />
                              )}
                              {joinedReferees.length === 0 && (
                                <span className="text-[11px] text-slate-500">
                                  Chưa có trọng tài tham gia — tạo link ở mục &quot;Link Mời Trọng Tài&quot; trong tab Thông Tin.
                                </span>
                              )}
                            </>
                          )}
                        </div>
                        {refereeAssignError?.matchId === m.id && (
                          <p
                            className="text-[11px] font-semibold text-rose-400 flex items-start gap-1.5"
                            data-testid={`tournament-referee-assign-error-${m.id}`}
                          >
                            <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                            <span>{refereeAssignError.message}</span>
                          </p>
                        )}
                      </div>
                    )}

                    {live && activeClub && (
                      <div
                        className="space-y-2 pt-2 border-t border-slate-800/80"
                        data-testid={`tournament-live-actions-${m.id}`}
                      >
                        {livePeriods.length > 1 && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            {livePeriods.map(([a, b], idx) => (
                              <span
                                key={idx}
                                className={`rounded-md border px-1.5 py-0.5 text-[10px] font-bold font-mono ${
                                  idx === live.state.currentPeriod
                                    ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                                    : 'border-slate-800 bg-slate-950 text-slate-400'
                                }`}
                              >
                                {a}-{b}
                              </span>
                            ))}
                          </div>
                        )}
                        <div className="flex flex-wrap items-center justify-between gap-2">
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
                              href={`/referee/admin/${activeClub.id}/${live.id}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-[11px] font-bold text-emerald-300"
                            >
                              <Radio className="w-3 h-3" />
                              <span>Nhập điểm &amp; Chốt tỉ số</span>
                            </a>
                          )}
                        </div>
                      </div>
                    )}

                    {liveActionError?.matchId === m.id && !isCompleted && !live && (
                      <p className="text-[11px] font-semibold text-rose-400 flex items-start gap-1.5">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>{liveActionError.message}</span>
                      </p>
                    )}

                    {isClubAdmin && !isTournamentCompleted && !live && (
                      <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-800/80">
                        {!isCompleted && (
                          <button
                            type="button"
                            disabled={savingAction !== null || startingLiveMatchId !== null || !canStartLive}
                            title={liveStartTitle}
                            onClick={() => handleStartTournamentLive(m)}
                            data-testid={`tournament-start-live-${m.id}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 text-[11px] font-bold text-rose-300 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                          >
                            {startingLiveMatchId === m.id ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Radio className="w-3 h-3" />
                            )}
                            <span>{startingLiveMatchId === m.id ? 'Đang bắt đầu...' : 'Bắt đầu trận'}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={savingAction !== null}
                          onClick={() => openEditMatchModal(m)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-bold text-slate-200 disabled:opacity-50 cursor-pointer"
                        >
                          <Edit3 className="w-3 h-3" />
                          <span>Sửa Trận</span>
                        </button>
                        <button
                          type="button"
                          disabled={savingAction !== null}
                          onClick={() => handleDeleteTournamentMatch(m)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/40 text-[11px] font-bold text-rose-400 disabled:opacity-50 cursor-pointer"
                        >
                          {savingAction === 'match-delete' ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Trash2 className="w-3 h-3" />
                          )}
                          <span>Xóa Trận</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
            </>
          )}
        </div>
      )}

      {/* MODAL 3: Update Tournament Match Score */}
      {recordingMatch && activeTourneyDetail && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl">
            <h3 className="text-lg font-bold text-white flex items-center gap-2">
              <Flame className="w-5 h-5 text-amber-400" />
              {recordingMatch.status === 'completed' ? 'Sửa Kết Quả Trận Đấu' : 'Cập Nhật Tỉ Số Trận Đấu'}
            </h3>

            <form onSubmit={handleUpdateMatchScore} noValidate className="space-y-4">
              <fieldset disabled={savingAction !== null} className="space-y-4">
              {scoreFormError && (
                <p className="text-xs font-semibold text-rose-400 flex items-start gap-1.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{scoreFormError}</span>
                </p>
              )}
              {isTournamentCompleted && (
                <p className="text-[11px] text-amber-300">
                  Giải đấu đã kết thúc. Thay đổi tỉ số sẽ tính lại thứ hạng và kết quả vòng loại trực tiếp.
                </p>
              )}
              {recordingMatch.status === 'completed' && (
                <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] font-semibold text-amber-200 flex items-start gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>
                    Lưu ý: Đây là kết quả chính thức của trận đã có kết quả (kể cả trận chốt từ nhập tỉ số trực tiếp).
                    Thay đổi tỉ số sẽ tính lại bảng xếp hạng, hiệu số và nhánh đấu loại trực tiếp.
                  </span>
                </div>
              )}
              {isTournamentScheduled && (
                <p className="text-[11px] text-amber-300">
                  Giải đấu chưa bắt đầu. Vui lòng bấm &apos;Bắt Đầu Giải&apos; trước khi nhập kết quả. Việc xếp
                  trận vào sân, phân công trọng tài và đặt giờ dự kiến vẫn thực hiện được trước khi giải bắt đầu.
                </p>
              )}
              {recordingMatch.status === 'completed' && (
                <p className="text-[11px] text-slate-400">
                  Kết quả hiện tại: <span className="font-mono font-bold text-slate-200">{recordingMatch.score}</span>.
                  Nhập tỉ số mới để ghi đè
                  {!isTournamentCompleted ? ', hoặc xóa kết quả để đưa trận về trạng thái chưa đấu' : ''}.
                </p>
              )}
              <div>
                <label className="text-xs font-bold text-slate-400 block mb-1">Chọn Đội Thắng *</label>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setMatchWinnerTeamId(recordingMatch.team1Id || null);
                      setScoreFormError(null);
                    }}
                    className={`py-3 px-3 rounded-xl font-bold text-xs border transition ${
                      matchWinnerTeamId === recordingMatch.team1Id
                        ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500'
                        : 'bg-slate-800 text-slate-400 border-slate-700'
                    }`}
                  >
                    <span className="block text-[10px] uppercase tracking-wider opacity-70">Đội 1</span>
                    <span className="block truncate mt-0.5" title={recordingTeam1Name}>
                      {recordingTeam1Name}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMatchWinnerTeamId(recordingMatch.team2Id || null);
                      setScoreFormError(null);
                    }}
                    className={`py-3 px-3 rounded-xl font-bold text-xs border transition ${
                      matchWinnerTeamId === recordingMatch.team2Id
                        ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500'
                        : 'bg-slate-800 text-slate-400 border-slate-700'
                    }`}
                  >
                    <span className="block text-[10px] uppercase tracking-wider opacity-70">Đội 2</span>
                    <span className="block truncate mt-0.5" title={recordingTeam2Name}>
                      {recordingTeam2Name}
                    </span>
                  </button>
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-400 block mb-1.5">
                  Tỉ số trận
                  {recordingCategory ? ` · ${recordingCategory.name}` : ''}
                </label>
                <div className="space-y-2" data-testid="score-sets-editor">
                  {scoreSets.map((row, idx) => (
                    <div
                      key={idx}
                      className="grid grid-cols-[62px_minmax(0,1fr)_16px_minmax(0,1fr)] items-center gap-2"
                    >
                      <span className="text-[11px] font-bold text-slate-400">
                        {manualScoreSetLabel(idx, recordingRules)}
                      </span>
                      <input
                        id={`tournament-score-set-${idx}-team1`}
                        type="text"
                        inputMode="numeric"
                        aria-label={`${manualScoreSetLabel(idx, recordingRules)} - Điểm: ${recordingTeam1Name}`}
                        data-testid={`score-set-${idx}-t1`}
                        value={row.t1}
                        onChange={(e) => {
                          const raw = e.target.value.replace(/[^\d]/g, '');
                          setScoreSets((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, t1: raw } : item))
                          );
                          setScoreFormError(null);
                        }}
                        className="bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-center font-mono font-bold text-lg text-white focus:outline-none focus:border-emerald-500"
                      />
                      <span className="text-center font-black text-slate-500">-</span>
                      <input
                        id={`tournament-score-set-${idx}-team2`}
                        type="text"
                        inputMode="numeric"
                        aria-label={`${manualScoreSetLabel(idx, recordingRules)} - Điểm: ${recordingTeam2Name}`}
                        data-testid={`score-set-${idx}-t2`}
                        value={row.t2}
                        onChange={(e) => {
                          const raw = e.target.value.replace(/[^\d]/g, '');
                          setScoreSets((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, t2: raw } : item))
                          );
                          setScoreFormError(null);
                        }}
                        className="bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-center font-mono font-bold text-lg text-white focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                  ))}
                </div>
                <div className="grid grid-cols-[62px_minmax(0,1fr)_16px_minmax(0,1fr)] gap-2 mt-1">
                  <span />
                  <span className="text-center text-[11px] font-bold text-slate-300 truncate" title={recordingTeam1Name}>
                    {recordingTeam1Name}
                  </span>
                  <span />
                  <span className="text-center text-[11px] font-bold text-slate-300 truncate" title={recordingTeam2Name}>
                    {recordingTeam2Name}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 mt-2 leading-relaxed">
                  Luật giải: {recordingRules.label}.
                  {recordingMaxSets > 1
                    ? ` Nhập các ${recordingRules.scoringMode === 'games' ? 'set' : 'ván'} đã thi đấu theo thứ tự; để trống các ván sau nếu trận kết thúc sớm.`
                    : ''}
                </p>
              </div>

              <div className="flex items-center justify-between gap-3 pt-2">
                <div>
                  {recordingMatch.status === 'completed' && !isTournamentCompleted && (
                    <button
                      type="button"
                      onClick={handleResetMatchResult}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/40 text-rose-400 text-xs font-bold transition cursor-pointer disabled:opacity-50"
                    >
                      {savingAction === 'reset-score' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RotateCcw className="w-3.5 h-3.5" />
                      )}
                      <span>Xóa Kết Quả</span>
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => { setRecordingMatch(null); setScoreSets([]); setScoreFormError(null); }}
                  className="px-4 py-2 rounded-lg bg-slate-800 text-slate-300 text-xs font-bold hover:bg-slate-700 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  data-testid="score-submit"
                  className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                >
                  {savingAction === 'score' ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Đang lưu...
                    </>
                  ) : recordingMatch.status === 'completed' ? (
                    'Lưu Kết Quả Mới'
                  ) : (
                    'Cập Nhật Bảng Xếp Hạng'
                  )}
                </button>
                </div>
              </div>
              </fieldset>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 4: Podium Honor Setup */}
      {showPodiumModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl">
            <h3 className="text-xl font-bold text-amber-400 flex items-center gap-2">
              <Trophy className="w-5 h-5" />
              Thiết Lập Bục Vinh Danh Vô Địch
            </h3>
            <p className="text-[11px] text-slate-400">
              {tournamentCategories.length > 1
                ? 'Bục vinh danh từng hạng mục được cập nhật tự động khi có kết quả trận (chung kết, tranh hạng ba). Mục này cập nhật bục vinh danh chung hiển thị trên banner giải.'
                : podiumHasThirdPlace
                  ? 'Hệ thống tự tạo trận tranh hạng ba giữa 2 đội thua bán kết; đội thắng được ghi Hạng Ba, đội thua Đồng Hạng Ba.'
                  : 'Giải không có trận tranh hạng ba: cả 2 đội thua bán kết được ghi Đồng Hạng Ba.'}
            </p>

            <form onSubmit={handleSavePodium} noValidate className="space-y-4">
              <fieldset disabled={savingAction !== null} className="space-y-4">
              {podiumFormError && (
                <p className="text-xs font-semibold text-rose-400 flex items-start gap-1.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{podiumFormError}</span>
                </p>
              )}
              <div>
                <label className="text-xs font-bold text-amber-300 block mb-1">🥇 Đội Vô Địch (Hạng 1)</label>
                <input
                  type="text"
                  value={champName}
                  onChange={(e) => { setChampName(e.target.value); setPodiumFormError(null); }}
                  placeholder="VD: Cặp Hùng & Quân"
                  className="w-full bg-slate-800 border border-amber-500/50 rounded-lg px-3 py-2 text-sm text-amber-300 font-bold focus:outline-none"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-300 block mb-1">🥈 Đội Á Quân (Hạng 2)</label>
                <input
                  type="text"
                  value={runnerUpName}
                  onChange={(e) => setRunnerUpName(e.target.value)}
                  placeholder="VD: Cặp Nam & Bảo"
                  className="w-full bg-slate-800 border border-slate-600 rounded-lg px-3 py-2 text-sm text-slate-200 focus:outline-none"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-amber-600 block mb-1">
                  🥉 {podiumHasThirdPlace ? 'Hạng Ba' : 'Đồng Hạng Ba'}
                </label>
                <input
                  type="text"
                  value={thirdPlaceName}
                  onChange={(e) => setThirdPlaceName(e.target.value)}
                  placeholder={podiumHasThirdPlace ? 'VD: Cặp Nghĩa & Trang' : 'VD: Đồng hạng ba: Cặp A, Cặp B'}
                  className="w-full bg-slate-800 border border-slate-600 rounded-lg px-3 py-2 text-sm text-slate-200 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-3">
                <button
                  type="button"
                  onClick={() => { setShowPodiumModal(false); setPodiumFormError(null); }}
                  className="px-4 py-2 rounded-lg bg-slate-800 text-slate-300 text-xs font-bold hover:bg-slate-700 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-lg bg-gradient-to-r from-amber-500 to-yellow-500 text-slate-950 text-xs font-black transition cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                >
                  {savingAction === 'podium' ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Đang lưu...
                    </>
                  ) : (
                    <>Vinh Danh &amp; Bắn Pháo Hoa 🎉</>
                  )}
                </button>
              </div>
              </fieldset>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 5: Add Knockout / Tournament Match */}
      {showAddMatchModal && activeTourneyDetail && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-lg font-bold text-white flex items-center gap-2">
                <Trophy className="w-5 h-5 text-emerald-400" />
                Xếp Cặp Trận Đấu Giải
              </h3>
              <button
                type="button"
                onClick={() => setShowAddMatchModal(false)}
                className="p-1 text-slate-400 hover:text-white rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {matchFormError && (
              <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs font-semibold">
                {matchFormError}
              </div>
            )}

            <form onSubmit={handleAddTournamentMatch} noValidate className="space-y-4">
              <fieldset disabled={savingAction !== null} className="space-y-4">
              {tournamentCategories.length > 0 && (
                <div>
                  <label className="text-xs font-bold text-slate-400 block mb-1">Hạng Mục Thi Đấu</label>
                  <select
                    value={newMatchCategoryId}
                    onChange={(e) => {
                      setNewMatchCategoryId(e.target.value);
                      setNewMatchGroupId('');
                      setNewMatchTeam1Id('');
                      setNewMatchTeam2Id('');
                      setMatchFormError(null);
                    }}
                    data-testid="new-match-category-select"
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                  >
                    {tournamentCategories.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name} · {categoryMetaLabel(cat)}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-400 block mb-1">Vòng Đấu</label>
                  <select
                    value={newMatchStage}
                    onChange={(e) => setNewMatchStage(e.target.value as KnockoutMatchDraft['stage'])}
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="quarter_final">Tứ Kết</option>
                    <option value="semi_final">Bán Kết</option>
                    <option value="final">Chung Kết</option>
                    <option value="third_place">Tranh Hạng Ba</option>
                    <option value="group">Vòng Bảng</option>
                  </select>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-400 block mb-1">Tên Trận Hiển Thị</label>
                  <input
                    type="text"
                    value={newMatchRoundName}
                    onChange={(e) => setNewMatchRoundName(e.target.value)}
                    placeholder="VD: Bán Kết 1"
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              {newMatchStage === 'group' && (
                <div>
                  <label className="text-xs font-bold text-slate-400 block mb-1">Bảng Đấu</label>
                  <select
                    value={newMatchGroupId}
                    onChange={(e) => setNewMatchGroupId(e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="">-- Chọn bảng --</option>
                    {newMatchGroupOptions.map((g) => (
                      <option key={g.id} value={g.id}>{g.name}</option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-400 block mb-1">Đội / Cặp 1</label>
                  <SearchableSelect
                    value={newMatchTeam1Id}
                    options={newMatchTeamOptions}
                    onChange={(next) => {
                      setNewMatchTeam1Id(next);
                      setMatchFormError(null);
                    }}
                    placeholder="-- Chọn đội 1 --"
                    ariaLabel="Tìm nhanh đội 1"
                    testId="new-match-team1-search"
                  />
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-400 block mb-1">Đội / Cặp 2</label>
                  <SearchableSelect
                    value={newMatchTeam2Id}
                    options={newMatchTeamOptions}
                    onChange={(next) => {
                      setNewMatchTeam2Id(next);
                      setMatchFormError(null);
                    }}
                    placeholder="-- Chọn đội 2 --"
                    ariaLabel="Tìm nhanh đội 2"
                    testId="new-match-team2-search"
                  />
                </div>
              </div>
              {newMatchPendingCount > 0 && (
                <p className="text-[11px] text-amber-300">
                  {newMatchPendingCount} đội chờ bổ sung không hiển thị để xếp lịch.
                </p>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-400 block mb-1">Giờ Thi Đấu Dự Kiến</label>
                  <input
                    type="time"
                    value={newMatchScheduledAt}
                    onChange={(e) => { setNewMatchScheduledAt(e.target.value); setMatchFormError(null); }}
                    data-testid="match-time-input"
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-400 block mb-1">Sân Thi Đấu</label>
                  <select
                    value={newMatchCourtId}
                    onChange={(e) => { setNewMatchCourtId(e.target.value); setMatchFormError(null); }}
                    data-testid="match-court-select"
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="">-- Chưa xếp sân --</option>
                    {tournamentCourts.map((court) => (
                      <option key={court.id} value={court.id}>{court.name}</option>
                    ))}
                  </select>
                </div>
              </div>
              <p className="text-[11px] text-slate-500">
                Giờ dự kiến theo định dạng 24h (HH:MM). Hệ thống tự chặn trùng đội hoặc trùng sân nếu cùng giờ hoặc cách nhau dưới 10 phút.
                {tournamentCourts.length === 0 && ' Giải chưa có sân — thêm sân trong phần Sửa Giải.'}
              </p>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddMatchModal(false)}
                  className="px-4 py-2 rounded-lg bg-slate-800 text-slate-300 text-xs font-bold hover:bg-slate-700 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                >
                  {savingAction === 'match' ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Đang lưu...
                    </>
                  ) : (
                    'Lưu Cặp Đấu'
                  )}
                </button>
              </div>
              </fieldset>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 6: Edit Tournament Match (schedule / pairing) */}
      {editingMatch && activeTourneyDetail && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-lg font-bold text-white flex items-center gap-2">
                <Edit3 className="w-5 h-5 text-emerald-400" />
                Sửa Trận Đấu
              </h3>
              <button
                type="button"
                onClick={() => setEditingMatch(null)}
                className="p-1 text-slate-400 hover:text-white rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {editMatchError && (
              <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs font-semibold">
                {editMatchError}
              </div>
            )}

            <form onSubmit={handleEditTournamentMatch} noValidate className="space-y-4">
              <fieldset disabled={savingAction !== null} className="space-y-4">
              {tournamentCategories.length > 0 && (
                <div>
                  <label className="text-xs font-bold text-slate-400 block mb-1">Hạng Mục Thi Đấu</label>
                  <select
                    value={editMatchCategoryId}
                    onChange={(e) => {
                      setEditMatchCategoryId(e.target.value);
                      setEditMatchGroupId('');
                      setEditMatchTeam1Id('');
                      setEditMatchTeam2Id('');
                      setEditMatchError(null);
                    }}
                    data-testid="edit-match-category-select"
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                  >
                    {tournamentCategories.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name} · {categoryMetaLabel(cat)}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-400 block mb-1">Vòng Đấu</label>
                  <select
                    value={editMatchStage}
                    onChange={(e) => setEditMatchStage(e.target.value as KnockoutMatchDraft['stage'])}
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="group">Vòng Bảng</option>
                    <option value="quarter_final">Tứ Kết</option>
                    <option value="semi_final">Bán Kết</option>
                    <option value="final">Chung Kết</option>
                    <option value="third_place">Tranh Hạng Ba</option>
                  </select>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-400 block mb-1">Tên Trận Hiển Thị</label>
                  <input
                    type="text"
                    value={editMatchRoundName}
                    onChange={(e) => setEditMatchRoundName(e.target.value)}
                    placeholder="VD: Bán Kết 1"
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              {editMatchStage === 'group' && (
                <div>
                  <label className="text-xs font-bold text-slate-400 block mb-1">Bảng Đấu</label>
                  <select
                    value={editMatchGroupId}
                    onChange={(e) => setEditMatchGroupId(e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="">-- Chọn bảng --</option>
                    {editMatchGroupOptions.map((g) => (
                      <option key={g.id} value={g.id}>{g.name}</option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-400 block mb-1">Đội / Cặp 1</label>
                  <SearchableSelect
                    value={editMatchTeam1Id}
                    options={editMatchTeamOptions}
                    onChange={(next) => {
                      setEditMatchTeam1Id(next);
                      setEditMatchError(null);
                    }}
                    placeholder="-- Chọn đội 1 --"
                    ariaLabel="Tìm nhanh đội 1"
                    testId="edit-match-team1-search"
                  />
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-400 block mb-1">Đội / Cặp 2</label>
                  <SearchableSelect
                    value={editMatchTeam2Id}
                    options={editMatchTeamOptions}
                    onChange={(next) => {
                      setEditMatchTeam2Id(next);
                      setEditMatchError(null);
                    }}
                    placeholder="-- Chọn đội 2 --"
                    ariaLabel="Tìm nhanh đội 2"
                    testId="edit-match-team2-search"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-400 block mb-1">Giờ Thi Đấu Dự Kiến</label>
                  <input
                    type="time"
                    value={editMatchScheduledAt}
                    onChange={(e) => { setEditMatchScheduledAt(e.target.value); setEditMatchError(null); }}
                    data-testid="edit-match-time-input"
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-400 block mb-1">Sân Thi Đấu</label>
                  <select
                    value={editMatchCourtId}
                    onChange={(e) => { setEditMatchCourtId(e.target.value); setEditMatchError(null); }}
                    data-testid="edit-match-court-select"
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="">-- Chưa xếp sân --</option>
                    {tournamentCourts.map((court) => (
                      <option key={court.id} value={court.id}>{court.name}</option>
                    ))}
                  </select>
                </div>
              </div>
              {editMatchLegacyTime && (
                <p className="text-[11px] text-amber-300">
                  Giờ cũ đang lưu ở dạng ghi chú: &quot;{editMatchLegacyTime}&quot;. Chọn giờ chuẩn HH:MM ở trên để
                  kiểm tra trùng đội/sân; để trống nếu muốn bỏ giờ.
                </p>
              )}
              <p className="text-[11px] text-slate-500">
                Hệ thống tự chặn trùng đội hoặc trùng sân nếu cùng giờ hoặc cách nhau dưới 10 phút.
              </p>

              {editingMatch.status === 'completed' && (
                <p className="text-[11px] text-amber-300">
                  Trận này đã có kết quả. Nếu đổi đội, kết quả hiện tại sẽ được xóa để nhập lại.
                </p>
              )}

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingMatch(null)}
                  className="px-4 py-2 rounded-lg bg-slate-800 text-slate-300 text-xs font-bold hover:bg-slate-700 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                >
                  {savingAction === 'match-edit' ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Đang lưu...
                    </>
                  ) : (
                    'Lưu Thay Đổi'
                  )}
                </button>
              </div>
              </fieldset>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: Edit Team (name / category / group / players) */}
      {editingTeam && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          data-testid="team-edit-modal"
        >
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-lg p-6 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-lg font-bold text-white flex items-center gap-2">
                <Edit3 className="w-5 h-5 text-emerald-400" />
                Sửa Đội / Cặp Đấu
              </h3>
              <button
                type="button"
                onClick={() => {
                  if (savingAction === 'team') return;
                  setEditingTeam(null);
                  setEditTeamError(null);
                }}
                disabled={savingAction === 'team'}
                className="p-1 text-slate-400 hover:text-white rounded-lg cursor-pointer disabled:opacity-50"
                aria-label="Đóng"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {editTeamError && (
              <div
                className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs font-semibold flex items-start gap-2"
                data-testid="team-edit-error"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span className="break-words">{editTeamError}</span>
              </div>
            )}

            <form onSubmit={handleUpdateTeam} noValidate className="space-y-4">
              <fieldset disabled={savingAction !== null} className="space-y-4">
                {tournamentCategories.length > 0 && (
                  <div>
                    <label className="text-xs font-bold text-slate-400 block mb-1">Hạng Mục Thi Đấu *</label>
                    <select
                      value={editTeamCategory ? String(editTeamCategory.id) : ''}
                      onChange={(e) => {
                        setEditTeamCategoryId(e.target.value);
                        setEditTeamGroupId('');
                        setEditTeamError(null);
                      }}
                      data-testid="team-edit-category"
                      className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                    >
                      {tournamentCategories.map((cat) => (
                        <option key={cat.id} value={cat.id}>
                          {cat.name} · {categoryMetaLabel(cat)}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="text-xs font-bold text-slate-400 block mb-1">Tên Đội / Cặp Đấu *</label>
                  <input
                    type="text"
                    value={editTeamName}
                    onChange={(e) => {
                      setEditTeamName(e.target.value);
                      setEditTeamError(null);
                    }}
                    data-testid="team-edit-name"
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-400 block mb-1">Phân Bảng Đấu</label>
                  <select
                    value={editTeamGroupId}
                    onChange={(e) => setEditTeamGroupId(e.target.value)}
                    data-testid="team-edit-group"
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="">-- Chưa xếp bảng --</option>
                    {editTeamGroups.map((g) => (
                      <option key={g.id} value={g.id}>{g.name}</option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-bold text-slate-400 block mb-1">Thành Viên 1</label>
                    <SearchableSelect
                      value={editTeamPlayer1Id}
                      options={editTeamPlayerOptions}
                      onChange={(next) => {
                        setEditTeamPlayer1Id(next);
                        if (next !== GUEST_PLAYER) setEditTeamPlayer1GuestName('');
                        setEditTeamError(null);
                      }}
                      placeholder="-- Không chọn --"
                      ariaLabel="Tìm thành viên 1"
                      testId="team-edit-player1-search"
                      emptyText="Không tìm thấy thành viên phù hợp"
                    />
                    {editTeamPlayer1Id === GUEST_PLAYER && (
                      <input
                        type="text"
                        value={editTeamPlayer1GuestName}
                        onChange={(e) => {
                          setEditTeamPlayer1GuestName(e.target.value);
                          setEditTeamError(null);
                        }}
                        placeholder="Nhập tên VĐV khách"
                        className="mt-2 w-full bg-slate-800 border border-amber-500/60 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-400"
                      />
                    )}
                  </div>
                  {editTeamMatchesDoubles && (
                    <div>
                      <label className="text-xs font-bold text-slate-400 block mb-1">Thành Viên 2</label>
                      <SearchableSelect
                        value={editTeamPlayer2Id}
                        options={editTeamPlayerOptions}
                        onChange={(next) => {
                          setEditTeamPlayer2Id(next);
                          if (next !== GUEST_PLAYER) setEditTeamPlayer2GuestName('');
                          setEditTeamError(null);
                        }}
                        placeholder="-- Không chọn --"
                        ariaLabel="Tìm thành viên 2"
                        testId="team-edit-player2-search"
                        emptyText="Không tìm thấy thành viên phù hợp"
                      />
                      {editTeamPlayer2Id === GUEST_PLAYER && (
                        <input
                          type="text"
                          value={editTeamPlayer2GuestName}
                          onChange={(e) => {
                            setEditTeamPlayer2GuestName(e.target.value);
                            setEditTeamError(null);
                          }}
                          placeholder="Nhập tên VĐV khách"
                          className="mt-2 w-full bg-slate-800 border border-amber-500/60 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-400"
                        />
                      )}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-bold text-slate-400 block mb-1">Trình Độ Đội</label>
                    <select
                      value={editTeamLevel}
                      onChange={(e) => setEditTeamLevel(e.target.value)}
                      className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                    >
                      <option value="">Tự suy ra từ thành viên / chưa rõ</option>
                      {['A', 'B', 'C', 'D', 'A-B', 'A-C', 'A-D', 'B-C', 'B-D', 'C-D'].map((level) => (
                        <option key={level} value={level}>{level}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-400 block mb-1">Giới Tính Đội</label>
                    <select
                      value={editTeamGender}
                      onChange={(e) => setEditTeamGender(e.target.value)}
                      className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                    >
                      <option value="">Tự suy ra từ thành viên / chưa rõ</option>
                      <option value="male">Nam</option>
                      <option value="female">Nữ</option>
                      <option value="other">Khác</option>
                      <option value="mixed">Đôi nam nữ</option>
                    </select>
                  </div>
                </div>

                <label className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/5 px-3.5 py-2.5 text-xs text-amber-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editTeamPending}
                    onChange={(e) => {
                      setEditTeamPending(e.target.checked);
                      setEditTeamError(null);
                    }}
                    className="mt-0.5 accent-amber-500"
                  />
                  <span>
                    <span className="font-bold">Đội chờ bổ sung VĐV</span> — cho phép lưu đội chỉ có tên khi chưa
                    đủ người và đội sẽ không được xếp lịch.
                  </span>
                </label>

                <p className="text-[11px] text-slate-500">
                  Nếu đội đã có trận đấu, hệ thống sẽ chặn đổi hạng mục/bảng để giữ đúng lịch và BXH.
                </p>

                <div className="flex items-center justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (savingAction === 'team') return;
                      setEditingTeam(null);
                      setEditTeamError(null);
                    }}
                    disabled={savingAction === 'team'}
                    className="px-4 py-2 rounded-lg bg-slate-800 text-slate-300 text-xs font-bold hover:bg-slate-700 cursor-pointer disabled:opacity-50"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    data-testid="team-edit-submit"
                    className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                  >
                    {savingAction === 'team' ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Đang lưu...
                      </>
                    ) : (
                      'Lưu Thay Đổi'
                    )}
                  </button>
                </div>
              </fieldset>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: Delete Team Confirm */}
      {teamDeleteConfirm && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          data-testid="team-delete-modal"
        >
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-3">
              <h3 className="text-lg font-bold text-white flex items-center gap-2">
                <Trash2 className="w-5 h-5 text-rose-400" />
                Xóa Đội / Cặp Đấu
              </h3>
              <button
                type="button"
                onClick={() => {
                  if (savingAction === 'team') return;
                  setTeamDeleteConfirm(null);
                  setTeamDeleteError(null);
                }}
                disabled={savingAction === 'team'}
                className="p-1 text-slate-400 hover:text-white rounded-lg cursor-pointer disabled:opacity-50"
                aria-label="Đóng"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-sm font-bold text-white break-words">
              Xóa đội &quot;{teamDeleteConfirm.team.name}&quot;?
            </p>
            <p className="text-xs text-slate-300 leading-relaxed break-words">
              {teamDeleteConfirm.message}
            </p>
            {teamDeleteError && (
              <div
                className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs font-semibold flex items-start gap-2"
                data-testid="team-delete-error"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span className="break-words">{teamDeleteError}</span>
              </div>
            )}
            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                data-testid="team-delete-cancel"
                onClick={() => {
                  if (savingAction === 'team') return;
                  setTeamDeleteConfirm(null);
                  setTeamDeleteError(null);
                }}
                disabled={savingAction === 'team'}
                className="px-4 py-2 rounded-lg bg-slate-800 text-slate-300 text-xs font-bold hover:bg-slate-700 cursor-pointer disabled:opacity-50"
              >
                Hủy
              </button>
              <button
                type="button"
                data-testid="team-delete-confirm-btn"
                onClick={() => void confirmDeleteTeam()}
                disabled={savingAction !== null}
                className="px-5 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold transition cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
              >
                {savingAction === 'team' ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Đang xóa...
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    Xóa Đội
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {deleteConfirm && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-tournament-title"
          data-testid="delete-tournament-modal"
        >
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-3">
              <h3 id="delete-tournament-title" className="text-lg font-bold text-white flex items-center gap-2">
                <Trash2 className="w-5 h-5 text-rose-400" />
                Xóa Giải Đấu
              </h3>
              <button
                type="button"
                onClick={() => {
                  if (savingAction === 'delete-tournament') return;
                  setDeleteConfirm(null);
                  setDeleteError(null);
                }}
                disabled={savingAction === 'delete-tournament'}
                className="p-1 text-slate-400 hover:text-white rounded-lg cursor-pointer disabled:opacity-50"
                aria-label="Đóng"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-2">
              <p className="text-sm font-bold text-white break-words">
                {deleteConfirm.warning ? 'CẢNH BÁO: ' : ''}Xóa giải đấu &quot;{deleteConfirm.name}&quot;?
              </p>
              <p className="text-xs text-slate-300 leading-relaxed break-words">{deleteConfirm.message}</p>
            </div>
            {deleteError && (
              <div
                className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs font-semibold flex items-start gap-2"
                data-testid="delete-tournament-error"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{deleteError}</span>
              </div>
            )}
            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                data-testid="delete-tournament-cancel"
                onClick={() => {
                  if (savingAction === 'delete-tournament') return;
                  setDeleteConfirm(null);
                  setDeleteError(null);
                }}
                disabled={savingAction === 'delete-tournament'}
                className="px-4 py-2 rounded-lg bg-slate-800 text-slate-300 text-xs font-bold hover:bg-slate-700 cursor-pointer disabled:opacity-50"
              >
                Hủy
              </button>
              <button
                type="button"
                data-testid="delete-tournament-confirm"
                onClick={confirmDeleteTournament}
                disabled={savingAction !== null}
                className="px-5 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold transition cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
              >
                {savingAction === 'delete-tournament' ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Đang xóa...
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    Xóa Giải
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
