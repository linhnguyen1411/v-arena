import type {
  LiveEvaluation,
  LiveHistoryEvent,
  LiveRules,
  LiveScoringMode,
  LiveSnapshot,
  LiveState,
} from '../types/index.ts';

export type LiveAction = 'increment' | 'decrement' | 'undo' | 'next_period';

export interface PendingLiveEvent {
  eventId: string;
  action: LiveAction;
  side: 1 | 2 | null;
  clientTimestamp: string;
}

export interface LiveRulesFormState {
  preset: string;
  sport: string;
  scoringMode: LiveScoringMode;
  pointsToWin: string;
  winBy: string;
  cap: string;
  setsToWin: string;
  allowDraw: boolean;
}

interface PresetDef {
  key: string;
  label: string;
  sport: string;
  scoringMode: LiveScoringMode;
  pointsToWin: number | null;
  winBy: number;
  cap: number | null;
  setsToWin: number;
  allowDraw: boolean;
  scoreUnit: string;
}

export const LIVE_PRESETS: PresetDef[] = [
  {
    key: 'badminton',
    label: 'Cầu lông — 21 điểm, cách biệt 2, trần 30 (1 ván)',
    sport: 'Cầu lông',
    scoringMode: 'points',
    pointsToWin: 21,
    winBy: 2,
    cap: 30,
    setsToWin: 1,
    allowDraw: false,
    scoreUnit: 'điểm',
  },
  {
    key: 'badminton_best_of_3',
    label: 'Cầu lông — 21 điểm, cách biệt 2, trần 30 (thắng 2 ván)',
    sport: 'Cầu lông',
    scoringMode: 'points',
    pointsToWin: 21,
    winBy: 2,
    cap: 30,
    setsToWin: 2,
    allowDraw: false,
    scoreUnit: 'điểm',
  },
  {
    key: 'pickleball_11',
    label: 'Pickleball — 11 điểm, cách biệt 2',
    sport: 'Pickleball',
    scoringMode: 'points',
    pointsToWin: 11,
    winBy: 2,
    cap: null,
    setsToWin: 1,
    allowDraw: false,
    scoreUnit: 'điểm',
  },
  {
    key: 'pickleball_15',
    label: 'Pickleball — 15 điểm, cách biệt 2',
    sport: 'Pickleball',
    scoringMode: 'points',
    pointsToWin: 15,
    winBy: 2,
    cap: null,
    setsToWin: 1,
    allowDraw: false,
    scoreUnit: 'điểm',
  },
  {
    key: 'tennis',
    label: 'Tennis — thắng 6 game, cách biệt 2, tie-break 7 (thắng 2 set)',
    sport: 'Tennis',
    scoringMode: 'games',
    pointsToWin: 6,
    winBy: 2,
    cap: 7,
    setsToWin: 2,
    allowDraw: false,
    scoreUnit: 'game',
  },
  {
    key: 'football',
    label: 'Bóng đá — tính bàn thắng (cho phép hòa)',
    sport: 'Bóng đá',
    scoringMode: 'goals',
    pointsToWin: null,
    winBy: 1,
    cap: null,
    setsToWin: 1,
    allowDraw: true,
    scoreUnit: 'bàn',
  },
];

const PRESET_MAP: Record<string, PresetDef> = Object.fromEntries(
  LIVE_PRESETS.map(p => [p.key, p])
);

export function defaultPresetForSport(sportHint?: string | null): string {
  const lowered = (sportHint || '').toLowerCase();
  if (lowered.includes('pickle')) return 'pickleball_11';
  if (lowered.includes('tennis') || lowered.includes('quần vợt')) return 'tennis';
  if (
    lowered.includes('bóng đá') ||
    lowered.includes('football') ||
    lowered.includes('soccer') ||
    lowered.includes('futsal')
  ) {
    return 'football';
  }
  return 'badminton';
}

function rulesLabel(rules: Omit<LiveRules, 'preset' | 'label'>): string {
  const { sport, scoringMode, pointsToWin, winBy, cap, setsToWin, allowDraw, scoreUnit } = rules;
  if (scoringMode === 'goals') {
    let label = `${sport}: tính ${scoreUnit} thắng`;
    if (allowDraw) label += ' (cho phép hòa)';
    return label;
  }
  if (scoringMode === 'games') {
    let label = `${sport}: thắng ${pointsToWin} ${scoreUnit}, cách biệt ${winBy}`;
    if (cap) label += `, tie-break ${cap}`;
    label += setsToWin > 1 ? ` (thắng ${setsToWin} set)` : ' (1 set)';
    return label;
  }
  let label = `${sport}: ${pointsToWin} ${scoreUnit}, cách biệt ${winBy}`;
  if (cap) label += `, trần ${cap}`;
  label += setsToWin > 1 ? ` (thắng ${setsToWin} ván)` : ' (1 ván)';
  return label;
}

function detectPreset(rules: Omit<LiveRules, 'preset' | 'label'>): string {
  for (const preset of LIVE_PRESETS) {
    if (
      rules.sport === preset.sport &&
      rules.scoringMode === preset.scoringMode &&
      rules.pointsToWin === preset.pointsToWin &&
      rules.winBy === preset.winBy &&
      rules.cap === preset.cap &&
      rules.setsToWin === preset.setsToWin &&
      rules.allowDraw === preset.allowDraw &&
      rules.scoreUnit === preset.scoreUnit
    ) {
      return preset.key;
    }
  }
  return 'custom';
}

function finishRules(base: Omit<LiveRules, 'preset' | 'label'>): LiveRules {
  return {
    ...base,
    preset: detectPreset(base),
    label: rulesLabel(base),
  };
}

export function defaultLiveRulesForSport(sportHint?: string | null): LiveRules {
  const key = defaultPresetForSport(sportHint);
  const preset = PRESET_MAP[key];
  return finishRules({
    sport: preset.sport,
    scoringMode: preset.scoringMode,
    pointsToWin: preset.pointsToWin,
    winBy: preset.winBy,
    cap: preset.cap,
    setsToWin: preset.setsToWin,
    allowDraw: preset.allowDraw,
    scoreUnit: preset.scoreUnit,
  });
}

export function rulesToForm(rules: LiveRules): LiveRulesFormState {
  return {
    preset: PRESET_MAP[rules.preset] ? rules.preset : 'custom',
    sport: rules.sport,
    scoringMode: rules.scoringMode,
    pointsToWin: rules.pointsToWin === null ? '' : String(rules.pointsToWin),
    winBy: String(rules.winBy),
    cap: rules.cap === null ? '' : String(rules.cap),
    setsToWin: String(rules.setsToWin),
    allowDraw: Boolean(rules.allowDraw),
  };
}

export function applyPresetToForm(form: LiveRulesFormState, presetKey: string): LiveRulesFormState {
  const preset = PRESET_MAP[presetKey];
  if (!preset) return { ...form, preset: 'custom' };
  return {
    preset: presetKey,
    sport: preset.sport,
    scoringMode: preset.scoringMode,
    pointsToWin: preset.pointsToWin === null ? '' : String(preset.pointsToWin),
    winBy: String(preset.winBy),
    cap: preset.cap === null ? '' : String(preset.cap),
    setsToWin: String(preset.setsToWin),
    allowDraw: preset.allowDraw,
  };
}

export function formToApiRules(form: LiveRulesFormState, fallbackSport?: string | null): Record<string, unknown> {
  const mode = form.scoringMode;
  const sport = (form.sport || '').trim() || (fallbackSport || 'Cầu lông').trim() || 'Cầu lông';
  const winBy = Number(form.winBy);
  const setsToWin = Number(form.setsToWin);
  if (mode === 'goals') {
    return {
      sport,
      scoringMode: 'goals',
      winBy: Number.isFinite(winBy) && winBy > 0 ? winBy : 1,
      setsToWin: 1,
      allowDraw: Boolean(form.allowDraw),
      cap: null,
      pointsToWin: null,
    };
  }
  const pointsRaw = form.pointsToWin.trim();
  const capRaw = form.cap.trim();
  return {
    sport,
    scoringMode: mode,
    pointsToWin: pointsRaw === '' ? null : Number(pointsRaw),
    winBy: Number.isFinite(winBy) && winBy > 0 ? winBy : 2,
    cap: capRaw === '' ? null : Number(capRaw),
    setsToWin: Number.isFinite(setsToWin) && setsToWin > 0 ? setsToWin : 1,
    allowDraw: false,
  };
}

/** Mirror backend normalize_rules for editor preview and client validation. */
export function normalizeLiveRules(
  raw: Record<string, unknown> | null | undefined,
  sportHint?: string | null
): LiveRules {
  const source = raw || {};
  const pick = (camel: string, snake?: string) => {
    if (camel in source) return source[camel];
    if (snake && snake in source) return source[snake];
    return undefined;
  };
  const presetKey = String(pick('preset') || '').trim().toLowerCase();
  const sportRaw = String(pick('sport') || '').trim();
  let base: Omit<LiveRules, 'preset' | 'label'>;
  if (PRESET_MAP[presetKey]) {
    const p = PRESET_MAP[presetKey];
    base = {
      sport: p.sport,
      scoringMode: p.scoringMode,
      pointsToWin: p.pointsToWin,
      winBy: p.winBy,
      cap: p.cap,
      setsToWin: p.setsToWin,
      allowDraw: p.allowDraw,
      scoreUnit: p.scoreUnit,
    };
  } else {
    const fallback = PRESET_MAP[defaultPresetForSport(sportRaw || sportHint)];
    base = {
      sport: fallback.sport,
      scoringMode: fallback.scoringMode,
      pointsToWin: fallback.pointsToWin,
      winBy: fallback.winBy,
      cap: fallback.cap,
      setsToWin: fallback.setsToWin,
      allowDraw: fallback.allowDraw,
      scoreUnit: fallback.scoreUnit,
    };
  }
  const sport = sportRaw || base.sport;
  const modeRaw = String(pick('scoringMode', 'scoring_mode') || base.scoringMode).trim().toLowerCase();
  const scoringMode: LiveScoringMode =
    modeRaw === 'games' || modeRaw === 'goals' ? modeRaw : 'points';
  if (scoringMode === 'goals') {
    const allowDrawRaw = pick('allowDraw', 'allow_draw');
    return finishRules({
      sport,
      scoringMode,
      pointsToWin: null,
      winBy: toInt(pick('winBy', 'win_by'), base.winBy),
      cap: null,
      setsToWin: 1,
      allowDraw: allowDrawRaw === undefined ? base.allowDraw : Boolean(allowDrawRaw),
      scoreUnit: 'bàn',
    });
  }
  const pointsRaw = pick('pointsToWin', 'points_to_win');
  const points = toInt(pointsRaw === '' || pointsRaw === undefined || pointsRaw === null ? base.pointsToWin : pointsRaw, base.pointsToWin ?? 21);
  let cap: number | null;
  if ('cap' in source) {
    const c = source.cap;
    cap = c === null || c === '' || c === 0 || c === '0' ? null : toInt(c, 1);
  } else {
    cap = base.cap;
  }
  return finishRules({
    sport,
    scoringMode,
    pointsToWin: points,
    winBy: toInt(pick('winBy', 'win_by'), base.winBy),
    cap,
    setsToWin: toInt(pick('setsToWin', 'sets_to_win'), base.setsToWin),
    allowDraw: false,
    scoreUnit: scoringMode === 'games' ? 'game' : 'điểm',
  });
}

function toInt(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

export function validateRulesForm(form: LiveRulesFormState): string | null {
  if (!form.sport.trim()) return 'Vui lòng nhập tên môn thể thao.';
  if (form.scoringMode === 'goals') {
    const winBy = Number(form.winBy);
    if (!Number.isInteger(winBy) || winBy < 1 || winBy > 10) {
      return 'Cách biệt thắng phải từ 1 đến 10.';
    }
    return null;
  }
  const points = Number(form.pointsToWin);
  if (!Number.isInteger(points) || points < 1 || points > 99) {
    return 'Điểm thắng phải từ 1 đến 99.';
  }
  const winBy = Number(form.winBy);
  if (!Number.isInteger(winBy) || winBy < 1 || winBy > 10) {
    return 'Cách biệt thắng phải từ 1 đến 10.';
  }
  const sets = Number(form.setsToWin);
  if (!Number.isInteger(sets) || sets < 1 || sets > 5) {
    return 'Số ván/set thắng phải từ 1 đến 5.';
  }
  if (form.cap.trim() !== '') {
    const cap = Number(form.cap);
    if (!Number.isInteger(cap) || cap < 1 || cap > 199) {
      return 'Trần điểm phải từ 1 đến 199 (hoặc để trống nếu không có trần).';
    }
    if (cap < points) return 'Trần điểm (cap) phải lớn hơn hoặc bằng điểm thắng.';
  }
  return null;
}

export function normalizeState(state: LiveState | null | undefined): LiveState {
  const periodsRaw = state?.periods;
  const periods: [number, number][] = [];
  if (Array.isArray(periodsRaw)) {
    for (const item of periodsRaw) {
      if (Array.isArray(item) && item.length === 2) {
        const a = Number(item[0]);
        const b = Number(item[1]);
        if (Number.isFinite(a) && Number.isFinite(b)) {
          periods.push([Math.max(0, Math.trunc(a)), Math.max(0, Math.trunc(b))]);
        }
      }
    }
  }
  if (periods.length === 0) periods.push([0, 0]);
  let current = Math.trunc(Number(state?.currentPeriod ?? periods.length - 1));
  if (!Number.isFinite(current)) current = periods.length - 1;
  current = Math.max(0, Math.min(current, periods.length - 1));
  return { periods, currentPeriod: current };
}

export function cloneState(state: LiveState): LiveState {
  return {
    periods: state.periods.map(([a, b]) => [a, b] as [number, number]),
    currentPeriod: state.currentPeriod,
  };
}

export function initialState(): LiveState {
  return { periods: [[0, 0]], currentPeriod: 0 };
}

export function periodWinner(a: number, b: number, rules: LiveRules): 1 | 2 | null {
  if (rules.scoringMode === 'goals' || rules.pointsToWin === null) return null;
  const target = rules.pointsToWin;
  const winBy = rules.winBy || 1;
  if (rules.cap !== null && rules.cap !== undefined) {
    if (a >= rules.cap && a > b) return 1;
    if (b >= rules.cap && b > a) return 2;
  }
  if (a >= target && a - b >= winBy) return 1;
  if (b >= target && b - a >= winBy) return 2;
  return null;
}

export function evaluateState(state: LiveState, rules: LiveRules): LiveEvaluation {
  const norm = normalizeState(state);
  const { periods, currentPeriod } = norm;
  const setsWon: [number, number] = [0, 0];
  for (const [left, right] of periods) {
    const winner = periodWinner(left, right, rules);
    if (winner === 1) setsWon[0] += 1;
    else if (winner === 2) setsWon[1] += 1;
  }
  const setsToWin = rules.setsToWin || 1;
  const finishSuggested = setsWon[0] >= setsToWin || setsWon[1] >= setsToWin;
  const suggestedWinnerSide: 1 | 2 | null =
    setsWon[0] >= setsToWin && setsWon[0] > setsWon[1]
      ? 1
      : setsWon[1] >= setsToWin && setsWon[1] > setsWon[0]
        ? 2
        : null;
  const current = periods[currentPeriod] || [0, 0];
  const currentPeriodWinner = periodWinner(current[0], current[1], rules);
  const periodSuggested =
    currentPeriodWinner !== null && !finishSuggested && periods.length < setsToWin * 2 - 1;
  const canFinalize = finishSuggested || current[0] !== current[1];
  return {
    setsWon,
    currentPeriod,
    current: [current[0], current[1]],
    periodWinnerSide: currentPeriodWinner,
    periodSuggested,
    suggestedPeriodWinnerSide: currentPeriodWinner,
    finishSuggested,
    suggestedWinnerSide,
    canFinalize,
  };
}

export function applyScoreState(
  state: LiveState,
  action: 'increment' | 'decrement',
  side: 1 | 2
): LiveState {
  const norm = cloneState(normalizeState(state));
  if (side !== 1 && side !== 2) throw new Error('Bên ghi điểm không hợp lệ.');
  const idx = side === 1 ? 0 : 1;
  const current = norm.periods[norm.currentPeriod];
  if (action === 'increment') {
    current[idx] += 1;
  } else {
    if (current[idx] <= 0) throw new Error('Điểm không được xuống dưới 0.');
    current[idx] -= 1;
  }
  return norm;
}

export function nextPeriodState(state: LiveState): LiveState {
  const norm = cloneState(normalizeState(state));
  norm.periods.push([0, 0]);
  norm.currentPeriod = norm.periods.length - 1;
  return norm;
}

export interface FinalizePreviewSuccess {
  ok: true;
  winnerSide: 1 | 2;
  scoreText: string;
  periods: [number, number][];
  setsWon: [number, number];
}

export interface FinalizePreviewError {
  ok: false;
  error: string;
}

export function finalizePreview(
  state: LiveState,
  rules: LiveRules
): FinalizePreviewSuccess | FinalizePreviewError {
  const norm = normalizeState(state);
  const periods = norm.periods.map(([a, b]) => [a, b] as [number, number]);
  while (periods.length > 1 && periods[periods.length - 1][0] === 0 && periods[periods.length - 1][1] === 0) {
    periods.pop();
  }
  const sets: [number, number] = [0, 0];
  for (const [left, right] of periods) {
    let winner = periodWinner(left, right, rules);
    if (winner === null) {
      if (left > right) winner = 1;
      else if (right > left) winner = 2;
    }
    if (winner === 1) sets[0] += 1;
    else if (winner === 2) sets[1] += 1;
    else if (rules.scoringMode === 'goals') {
      return { ok: false, error: 'Tỉ số đang hòa, chưa xác định đội thắng để chốt kết quả.' };
    } else if (periods.length === 1) {
      return { ok: false, error: 'Tỉ số đang hòa, chưa xác định đội thắng để chốt kết quả.' };
    }
  }
  if (sets[0] === sets[1]) {
    return {
      ok: false,
      error: 'Tỉ số đang hòa hoặc chưa phân định thắng thua, chưa thể chốt kết quả.',
    };
  }
  return {
    ok: true,
    winnerSide: sets[0] > sets[1] ? 1 : 2,
    scoreText: periods.map(([a, b]) => `${a}-${b}`).join(', '),
    periods,
    setsWon: sets,
  };
}

export function formatPeriodLabel(index: number, rules: LiveRules): string {
  if (rules.scoringMode === 'goals') return 'Hiệp';
  if (rules.scoringMode === 'games') return `Set ${index + 1}`;
  return `Ván ${index + 1}`;
}

export function formatStateScore(state: LiveState): string {
  return state.periods.map(([a, b]) => `${a}-${b}`).join(', ');
}

export function scoreTextParts(score: string | null | undefined): [number, number][] {
  const parts: [number, number][] = [];
  for (const raw of String(score || '').split(',')) {
    const part = raw.trim();
    if (!part || !part.includes('-')) continue;
    const [left, right] = part.split('-', 2);
    const a = Number(left.trim());
    const b = Number(right.trim());
    if (Number.isFinite(a) && Number.isFinite(b)) {
      parts.push([Math.max(0, Math.trunc(a)), Math.max(0, Math.trunc(b))]);
    }
  }
  return parts;
}

export interface OptimisticView {
  state: LiveState;
  evaluation: LiveEvaluation;
  score: {
    team1: number;
    team2: number;
    periods: [number, number][];
    currentPeriod: number;
    setsWon: [number, number];
  };
  undoAvailable: boolean;
  pendingCount: number;
  pendingPointCount: number;
}

interface VirtualActive {
  type: 'point' | 'next_period';
  before: LiveState;
  pending: boolean;
}

export function buildOptimisticView(
  snapshot: LiveSnapshot,
  pending: PendingLiveEvent[]
): OptimisticView {
  let state = normalizeState(snapshot.state);
  const active: VirtualActive[] = [];
  const history = snapshot.history || [];
  const serverEvents = [...history].sort((a, b) => a.seq - b.seq);
  const serverUndonePointByUndo = new Set<number>();
  for (const evt of serverEvents) {
    if (evt.action === 'undo' && evt.targetSeq !== null) {
      serverUndonePointByUndo.add(evt.targetSeq);
    }
  }
  for (const evt of serverEvents) {
    if (evt.action !== 'increment' && evt.action !== 'decrement') continue;
    if (evt.undone || serverUndonePointByUndo.has(evt.seq)) continue;
    active.push({
      type: 'point',
      before: normalizeState(evt.before as LiveState),
      pending: false,
    });
  }

  let pendingPointCount = 0;
  for (const item of pending) {
    if (item.action === 'increment' || item.action === 'decrement') {
      const before = cloneState(state);
      try {
        state = applyScoreState(state, item.action, (item.side || 1) as 1 | 2);
      } catch {
        continue;
      }
      active.push({ type: 'point', before, pending: true });
      pendingPointCount += 1;
    } else if (item.action === 'next_period') {
      const before = cloneState(state);
      state = nextPeriodState(state);
      active.push({ type: 'next_period', before, pending: true });
    } else if (item.action === 'undo') {
      let targetIdx = -1;
      for (let i = active.length - 1; i >= 0; i -= 1) {
        if (active[i].type === 'point') {
          targetIdx = i;
          break;
        }
      }
      if (targetIdx === -1) continue;
      const target = active[targetIdx];
      state = cloneState(target.before);
      active.splice(targetIdx);
      if (target.pending) pendingPointCount = Math.max(0, pendingPointCount - 1);
    }
  }

  const normalized = normalizeState(state);
  const evaluation = evaluateState(normalized, snapshot.rules);
  const current = normalized.periods[normalized.currentPeriod] || [0, 0];
  const undoAvailable = active.some(entry => entry.type === 'point');
  return {
    state: normalized,
    evaluation,
    score: {
      team1: current[0],
      team2: current[1],
      periods: normalized.periods,
      currentPeriod: normalized.currentPeriod,
      setsWon: evaluation.setsWon,
    },
    undoAvailable,
    pendingCount: pending.length,
    pendingPointCount,
  };
}

export function reconcilePendingWithSnapshot(
  pending: PendingLiveEvent[],
  snapshot: LiveSnapshot
): PendingLiveEvent[] {
  if (pending.length === 0) return pending;
  const history = snapshot.history;
  if (!history || history.length === 0) return pending;
  const known = new Set(history.map(e => e.eventId));
  return pending.filter(item => !known.has(item.eventId));
}

export function activeHistoryPoints(history: LiveHistoryEvent[] | undefined): LiveHistoryEvent[] {
  if (!history) return [];
  return history.filter(
    evt => !evt.undone && (evt.action === 'increment' || evt.action === 'decrement')
  );
}
