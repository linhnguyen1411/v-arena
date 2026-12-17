import React from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  Link2,
  Lock,
  MapPin,
  Phone,
  User,
} from 'lucide-react';
import {
  CLUB_REGION_SUGGESTIONS,
  CLUB_SPORT_OPTIONS,
  ClubCreateFormValues,
  toClubSlug,
} from '../lib/club-form.ts';

interface ClubCreateFieldsProps {
  values: ClubCreateFormValues;
  onChange: (next: ClubCreateFormValues) => void;
  slugError?: string | null;
  idPrefix?: string;
  showViewPassword?: boolean;
  onToggleViewPassword?: () => void;
}

const inputClass =
  'w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500';

const labelClass = 'text-xs font-bold text-slate-300 flex items-center gap-1 mb-1';

export const ClubCreateFields: React.FC<ClubCreateFieldsProps> = ({
  values,
  onChange,
  slugError = null,
  idPrefix = 'club',
  showViewPassword = false,
  onToggleViewPassword,
}) => {
  const patch = (partial: Partial<ClubCreateFormValues>) => onChange({ ...values, ...partial });

  const handleNameChange = (val: string) => {
    const next: Partial<ClubCreateFormValues> = { name: val };
    if (!values.slugEdited) {
      next.slug = toClubSlug(val);
    }
    patch(next);
  };

  const handleSlugChange = (val: string) => {
    patch({ slugEdited: true, slug: toClubSlug(val) });
  };

  return (
    <div className="space-y-3.5">
      <div>
        <label htmlFor={`${idPrefix}-name`} className={labelClass}>
          Tên Câu Lạc Bộ <span className="text-rose-400">*</span>
        </label>
        <input
          id={`${idPrefix}-name`}
          name={`${idPrefix}-club-name`}
          type="text"
          autoComplete="off"
          value={values.name}
          onChange={(e) => handleNameChange(e.target.value)}
          placeholder="VD: CLB Cầu Lông Bình Thạnh"
          className={inputClass}
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor={`${idPrefix}-slug`} className={labelClass}>
            <Link2 className="w-3.5 h-3.5 text-emerald-400" />
            Đường dẫn riêng (Slug CLB)
          </label>
          <div
            className={`flex items-center bg-slate-950 border rounded-xl overflow-hidden focus-within:border-emerald-500 ${
              slugError ? 'border-rose-500/70' : 'border-slate-700'
            }`}
          >
            <span className="pl-3 pr-1 text-xs font-mono text-slate-500 select-none">/</span>
            <input
              id={`${idPrefix}-slug`}
              name={`${idPrefix}-club-slug`}
              type="text"
              autoComplete="off"
              value={values.slug}
              onChange={(e) => handleSlugChange(e.target.value)}
              placeholder="ten-clb"
              className="w-full bg-transparent pr-3 py-2.5 text-sm font-mono text-emerald-400 focus:outline-none"
            />
          </div>
          {slugError && <p className="mt-1 text-[11px] font-semibold text-rose-400">{slugError}</p>}
        </div>

        <div>
          <label htmlFor={`${idPrefix}-sport`} className={labelClass}>
            Bộ môn thể thao
          </label>
          <select
            id={`${idPrefix}-sport`}
            name={`${idPrefix}-club-sport`}
            value={values.sport}
            onChange={(e) => patch({ sport: e.target.value })}
            className={inputClass}
          >
            {CLUB_SPORT_OPTIONS.map((sport) => (
              <option key={sport} value={sport}>
                {sport}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor={`${idPrefix}-region`} className={labelClass}>
            <MapPin className="w-3.5 h-3.5 text-slate-400" />
            Khu vực (Tỉnh / Thành phố)
          </label>
          <input
            id={`${idPrefix}-region`}
            name={`${idPrefix}-club-region`}
            type="text"
            list={`${idPrefix}-region-list`}
            autoComplete="off"
            value={values.region}
            onChange={(e) => patch({ region: e.target.value })}
            placeholder="VD: TP. Hồ Chí Minh"
            className={inputClass}
          />
          <datalist id={`${idPrefix}-region-list`}>
            {CLUB_REGION_SUGGESTIONS.map((region) => (
              <option key={region} value={region} />
            ))}
          </datalist>
        </div>

        <div>
          <label htmlFor={`${idPrefix}-location`} className={labelClass}>
            <MapPin className="w-3.5 h-3.5 text-slate-400" />
            Địa điểm sân (Quận, Phường)
          </label>
          <input
            id={`${idPrefix}-location`}
            name={`${idPrefix}-club-location`}
            type="text"
            autoComplete="off"
            value={values.location}
            onChange={(e) => patch({ location: e.target.value })}
            placeholder="VD: Quận Bình Thạnh"
            className={inputClass}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor={`${idPrefix}-admin-username`} className={labelClass}>
            <User className="w-3.5 h-3.5 text-slate-400" />
            ID Đăng Nhập Admin <span className="text-rose-400">*</span>
          </label>
          <input
            id={`${idPrefix}-admin-username`}
            name={`${idPrefix}-club-admin-id`}
            type="text"
            autoComplete="off"
            value={values.adminUsername}
            onChange={(e) => patch({ adminUsername: e.target.value })}
            placeholder="VD: admin_clb"
            className={inputClass}
          />
        </div>

        <div>
          <label htmlFor={`${idPrefix}-admin-password`} className={labelClass}>
            <Lock className="w-3.5 h-3.5 text-slate-400" />
            Mật Khẩu Admin <span className="text-rose-400">*</span>
          </label>
          <input
            id={`${idPrefix}-admin-password`}
            name={`${idPrefix}-club-admin-pass`}
            type="password"
            autoComplete="new-password"
            value={values.adminPassword}
            onChange={(e) => patch({ adminPassword: e.target.value })}
            placeholder="Nhập mật khẩu Admin"
            className={inputClass}
          />
        </div>
      </div>

      <div>
        <label htmlFor={`${idPrefix}-view-password`} className={labelClass}>
          <Lock className="w-3.5 h-3.5 text-amber-400" />
          Mật Khẩu CLB (Để vào xem /{values.slug || 'ten-clb'}) <span className="text-rose-400">*</span>
        </label>
        <div className="relative">
          <input
            id={`${idPrefix}-view-password`}
            name={`${idPrefix}-club-view-pass`}
            type={showViewPassword ? 'text' : 'password'}
            autoComplete="new-password"
            value={values.viewPassword}
            onChange={(e) => patch({ viewPassword: e.target.value })}
            placeholder="Đặt mật khẩu riêng cho thành viên xem CLB (khác MK Admin)"
            className={`${inputClass} pr-10`}
          />
          {onToggleViewPassword && (
            <button
              type="button"
              onClick={onToggleViewPassword}
              className="absolute right-2 top-2 p-1.5 text-slate-400 hover:text-white rounded-lg transition cursor-pointer"
              title={showViewPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
              aria-label={showViewPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
            >
              {showViewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor={`${idPrefix}-phone`} className={labelClass}>
            <Phone className="w-3.5 h-3.5 text-slate-400" />
            Số Điện Thoại (SĐT) <span className="text-rose-400">*</span>
          </label>
          <input
            id={`${idPrefix}-phone`}
            name={`${idPrefix}-club-phone`}
            type="tel"
            autoComplete="off"
            value={values.phone}
            onChange={(e) => patch({ phone: e.target.value })}
            placeholder="Nhập số điện thoại liên hệ"
            className={inputClass}
          />
        </div>

        <div>
          <label htmlFor={`${idPrefix}-fee`} className={labelClass}>
            Phạt Thua / Người (VNĐ)
          </label>
          <input
            id={`${idPrefix}-fee`}
            name={`${idPrefix}-club-fee`}
            type="number"
            step={5000}
            min={0}
            value={values.defaultLossFeePerPlayer}
            onChange={(e) => patch({ defaultLossFeePerPlayer: Number(e.target.value) })}
            className={`${inputClass} font-bold text-emerald-400`}
          />
        </div>
      </div>

      <div>
        <label htmlFor={`${idPrefix}-description`} className={labelClass}>
          <CheckCircle2 className="w-3.5 h-3.5 text-slate-400" />
          Giới thiệu CLB (không bắt buộc)
        </label>
        <textarea
          id={`${idPrefix}-description`}
          name={`${idPrefix}-club-description`}
          rows={2}
          value={values.description}
          onChange={(e) => patch({ description: e.target.value })}
          placeholder="Lịch sinh hoạt, sân cố định, quy định đóng quỹ..."
          className={`${inputClass} resize-none`}
        />
      </div>
    </div>
  );
};
