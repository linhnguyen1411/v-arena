import React from 'react';
import type { LiveScoringMode } from '../types/index.ts';
import {
  LIVE_PRESETS,
  applyPresetToForm,
  formToApiRules,
  normalizeLiveRules,
  validateRulesForm,
  type LiveRulesFormState,
} from '../utils/liveRules.ts';

interface LiveRulesEditorProps {
  value: LiveRulesFormState;
  onChange: (next: LiveRulesFormState) => void;
  disabled?: boolean;
  sportHint?: string | null;
  testIdPrefix?: string;
  compact?: boolean;
}

const inputClass =
  'w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-emerald-500 focus:outline-none disabled:opacity-60';

export const LiveRulesEditor: React.FC<LiveRulesEditorProps> = ({
  value,
  onChange,
  disabled = false,
  sportHint,
  testIdPrefix = 'live-rules',
  compact = false,
}) => {
  const preview = normalizeLiveRules(formToApiRules(value, sportHint), sportHint);
  const validationError = validateRulesForm(value);

  const patch = (partial: Partial<LiveRulesFormState>) => {
    onChange({ ...value, ...partial });
  };

  const handlePresetChange = (key: string) => {
    if (key === 'custom') {
      onChange({ ...value, preset: 'custom' });
    } else {
      onChange(applyPresetToForm(value, key));
    }
  };

  const isGoals = value.scoringMode === 'goals';

  return (
    <div className="space-y-3" data-testid={`${testIdPrefix}-root`}>
      <div className={compact ? 'grid grid-cols-1 gap-3' : 'grid grid-cols-1 gap-3 sm:grid-cols-2'}>
        <label className="block space-y-1 sm:col-span-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Luật tính điểm
          </span>
          <select
            value={value.preset}
            disabled={disabled}
            onChange={e => handlePresetChange(e.target.value)}
            className={inputClass}
            data-testid={`${testIdPrefix}-preset`}
          >
            {LIVE_PRESETS.map(preset => (
              <option key={preset.key} value={preset.key}>
                {preset.label}
              </option>
            ))}
            <option value="custom">Tùy chỉnh…</option>
          </select>
        </label>

        <label className="block space-y-1">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Môn thể thao
          </span>
          <input
            type="text"
            value={value.sport}
            disabled={disabled}
            maxLength={50}
            onChange={e => patch({ sport: e.target.value, preset: 'custom' })}
            className={inputClass}
            placeholder="Cầu lông, Pickleball, Tennis, Bóng đá…"
            data-testid={`${testIdPrefix}-sport`}
          />
        </label>

        <label className="block space-y-1">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Cách tính
          </span>
          <select
            value={value.scoringMode}
            disabled={disabled}
            onChange={e => {
              const mode = e.target.value as LiveScoringMode;
              if (mode === 'goals') {
                patch({
                  preset: 'custom',
                  scoringMode: 'goals',
                  pointsToWin: '',
                  cap: '',
                  winBy: '1',
                  setsToWin: '1',
                  allowDraw: true,
                });
              } else {
                patch({
                  preset: 'custom',
                  scoringMode: mode,
                  pointsToWin: mode === 'games' ? '6' : '21',
                  cap: mode === 'games' ? '7' : '30',
                  winBy: '2',
                  setsToWin: mode === 'games' ? '2' : '1',
                  allowDraw: false,
                });
              }
            }}
            className={inputClass}
            data-testid={`${testIdPrefix}-mode`}
          >
            <option value="points">Điểm (cầu lông, pickleball…)</option>
            <option value="games">Game/Set (tennis…)</option>
            <option value="goals">Bàn thắng (bóng đá…)</option>
          </select>
        </label>

        {!isGoals && (
          <>
            <label className="block space-y-1">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                {value.scoringMode === 'games' ? 'Game thắng set' : 'Điểm thắng ván'}
              </span>
              <input
                type="number"
                min={1}
                max={99}
                value={value.pointsToWin}
                disabled={disabled}
                onChange={e => patch({ pointsToWin: e.target.value, preset: 'custom' })}
                className={inputClass}
                data-testid={`${testIdPrefix}-to-win`}
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Cách biệt thắng
              </span>
              <input
                type="number"
                min={1}
                max={10}
                value={value.winBy}
                disabled={disabled}
                onChange={e => patch({ winBy: e.target.value, preset: 'custom' })}
                className={inputClass}
                data-testid={`${testIdPrefix}-win-by`}
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Trần điểm (để trống nếu không có)
              </span>
              <input
                type="number"
                min={1}
                max={199}
                value={value.cap}
                disabled={disabled}
                onChange={e => patch({ cap: e.target.value, preset: 'custom' })}
                className={inputClass}
                placeholder="VD: 30"
                data-testid={`${testIdPrefix}-cap`}
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Số ván/set cần thắng
              </span>
              <input
                type="number"
                min={1}
                max={5}
                value={value.setsToWin}
                disabled={disabled}
                onChange={e => patch({ setsToWin: e.target.value, preset: 'custom' })}
                className={inputClass}
                data-testid={`${testIdPrefix}-sets`}
              />
            </label>
          </>
        )}

        {isGoals && (
          <>
            <label className="block space-y-1">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Cách biệt thắng
              </span>
              <input
                type="number"
                min={1}
                max={10}
                value={value.winBy}
                disabled={disabled}
                onChange={e => patch({ winBy: e.target.value, preset: 'custom' })}
                className={inputClass}
                data-testid={`${testIdPrefix}-win-by`}
              />
            </label>
            <label className="flex items-center gap-2 pt-6 text-sm text-slate-300">
              <input
                type="checkbox"
                checked={value.allowDraw}
                disabled={disabled}
                onChange={e => patch({ allowDraw: e.target.checked, preset: 'custom' })}
                className="h-4 w-4 rounded border-slate-600 bg-slate-900 accent-emerald-500"
                data-testid={`${testIdPrefix}-allow-draw`}
              />
              Cho phép hòa
            </label>
          </>
        )}
      </div>

      <div className="rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs text-slate-300">
        <span className="font-bold uppercase tracking-wider text-slate-500">Xem trước: </span>
        <span data-testid={`${testIdPrefix}-preview`}>{preview.label}</span>
      </div>
      {validationError && (
        <p className="text-xs font-semibold text-rose-400" data-testid={`${testIdPrefix}-error`}>
          {validationError}
        </p>
      )}
    </div>
  );
};
