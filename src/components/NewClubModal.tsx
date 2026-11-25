import React, { useState } from 'react';
import { useClub } from '../context/ClubContext.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { api } from '../services/api.ts';
import { Building2, X, User, Lock, Phone, Link2, MapPin, Eye, EyeOff, CheckCircle2 } from 'lucide-react';

interface NewClubModalProps {
  isOpen: boolean;
  onClose: () => void;
}

function toSlug(val: string): string {
  return val
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');
}

export const NewClubModal: React.FC<NewClubModalProps> = ({ isOpen, onClose }) => {
  const { clubs, refreshClubs, setActiveClub } = useClub();
  const { setClubAdminSession } = useAuth();

  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [adminUsername, setAdminUsername] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [viewPassword, setViewPassword] = useState('');
  const [showViewPassword, setShowViewPassword] = useState(false);
  const [phone, setPhone] = useState('');
  const [location, setLocation] = useState('');
  const [defaultFee, setDefaultFee] = useState<number>(20000);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [slugError, setSlugError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (!isOpen) return null;

  const handleNameChange = (val: string) => {
    setName(val);
    if (!slugEdited) {
      setSlug(toSlug(val));
    }
    setErrorMsg(null);
    setSlugError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || successMsg) return;
    setErrorMsg(null);
    setSlugError(null);

    if (!name.trim() || !adminUsername.trim() || !adminPassword.trim() || !viewPassword.trim() || !phone.trim()) {
      setErrorMsg('Vui lòng điền đủ Tên CLB, ID Admin, Mật khẩu Admin, Mật khẩu CLB và SĐT.');
      return;
    }

    if (viewPassword.trim() === adminPassword.trim()) {
      setErrorMsg('Mật khẩu CLB (để xem) phải khác với Mật khẩu Admin.');
      return;
    }

    const finalSlug = slug.trim() || toSlug(name);
    if (clubs.some((club) => club.slug === finalSlug)) {
      setSlugError('Slug này đã được sử dụng, vui lòng chọn slug khác.');
      return;
    }

    try {
      setSubmitting(true);
      const { club, adminToken } = await api.createClub(
        {
          name: name.trim(),
          slug: finalSlug,
          adminUsername: adminUsername.trim(),
          adminPassword: adminPassword,
          viewPassword: viewPassword.trim(),
          phone: phone.trim(),
          location: location.trim(),
          defaultLossFeePerPlayer: defaultFee,
          currency: 'VND',
        }
      );

      setClubAdminSession(club.id, club.adminUsername || adminUsername.trim(), adminToken);
      await refreshClubs();
      setActiveClub(club, true);

      setSuccessMsg(`Đã tạo CLB "${club.name}" — bạn đã được đăng nhập Admin.`);
      setTimeout(() => {
        setName('');
        setSlug('');
        setSlugEdited(false);
        setAdminUsername('');
        setAdminPassword('');
        setViewPassword('');
        setPhone('');
        setLocation('');
        setSuccessMsg(null);
        onClose();
      }, 1400);
    } catch (err: any) {
      const message = err.message || 'Không thể tạo CLB mới. Vui lòng thử lại.';
      if (/slug/i.test(message)) {
        setSlugError(message);
      } else {
        setErrorMsg(message);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-slate-900 border border-slate-800 rounded-t-3xl sm:rounded-2xl w-full max-w-md p-5 sm:p-6 space-y-4 shadow-2xl animate-in slide-in-from-bottom sm:zoom-in-95 duration-200 max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <h3 className="text-base sm:text-lg font-extrabold text-white flex items-center gap-2">
            <Building2 className="w-5 h-5 text-emerald-400" />
            Tạo Nhanh Câu Lạc Bộ
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {successMsg && (
          <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-xs font-semibold flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{successMsg}</span>
          </div>
        )}

        {errorMsg && (
          <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs font-semibold">
            {errorMsg}
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="space-y-3.5">
          <div>
            <label className="text-xs font-bold text-slate-300 block mb-1">
              Tên Câu Lạc Bộ <span className="text-rose-400">*</span>
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => handleNameChange(e.target.value)}
              placeholder="VD: CLB Cầu Lông Bình Thạnh"
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label className="text-xs font-bold text-slate-300 flex items-center gap-1 mb-1">
              <Link2 className="w-3.5 h-3.5 text-emerald-400" />
              Đường dẫn riêng (Slug CLB)
            </label>
            <div className={`flex items-center bg-slate-950 border rounded-xl overflow-hidden focus-within:border-emerald-500 ${
              slugError ? 'border-rose-500/70' : 'border-slate-700'
            }`}>
              <span className="pl-3 pr-1 text-xs font-mono text-slate-500 select-none">/</span>
              <input
                type="text"
                value={slug}
                onChange={(e) => {
                  setSlugEdited(true);
                  setSlug(toSlug(e.target.value));
                  setSlugError(null);
                }}
                placeholder="ten-clb"
                className="w-full bg-transparent pr-3 py-2.5 text-sm font-mono text-emerald-400 focus:outline-none"
              />
            </div>
            {slugError && (
              <p className="mt-1 text-[11px] font-semibold text-rose-400">{slugError}</p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold text-slate-300 flex items-center gap-1 mb-1">
                <User className="w-3.5 h-3.5 text-slate-400" />
                ID Đăng Nhập Admin <span className="text-rose-400">*</span>
              </label>
              <input
                type="text"
                autoComplete="username"
                value={adminUsername}
                onChange={(e) => { setAdminUsername(e.target.value); setErrorMsg(null); }}
                placeholder="VD: admin_clb"
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-slate-300 flex items-center gap-1 mb-1">
                <Lock className="w-3.5 h-3.5 text-slate-400" />
                Mật Khẩu Admin <span className="text-rose-400">*</span>
              </label>
              <input
                type="password"
                autoComplete="new-password"
                value={adminPassword}
                onChange={(e) => { setAdminPassword(e.target.value); setErrorMsg(null); }}
                placeholder="Nhập mật khẩu Admin"
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          <div>
            <label className="text-xs font-bold text-slate-300 flex items-center gap-1 mb-1">
              <Lock className="w-3.5 h-3.5 text-amber-400" />
              Mật Khẩu CLB (Để vào xem /{slug || 'ten-clb'}) <span className="text-rose-400">*</span>
            </label>
            <div className="relative">
              <input
                type={showViewPassword ? 'text' : 'password'}
                value={viewPassword}
                onChange={(e) => { setViewPassword(e.target.value); setErrorMsg(null); }}
                placeholder="Đặt mật khẩu riêng cho thành viên xem CLB (khác MK Admin)"
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 pr-10 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
              />
              <button
                type="button"
                onClick={() => setShowViewPassword((visible) => !visible)}
                className="absolute right-2 top-2 p-1.5 text-slate-400 hover:text-white rounded-lg transition cursor-pointer"
                title={showViewPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                aria-label={showViewPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
              >
                {showViewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold text-slate-300 flex items-center gap-1 mb-1">
                <Phone className="w-3.5 h-3.5 text-slate-400" />
                Số Điện Thoại (SĐT) <span className="text-rose-400">*</span>
              </label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => { setPhone(e.target.value); setErrorMsg(null); }}
                placeholder="0901234567"
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-slate-300 block mb-1">
                Phạt Thua / Người (VNĐ)
              </label>
              <input
                type="number"
                step={5000}
                min={0}
                value={defaultFee}
                onChange={(e) => setDefaultFee(Number(e.target.value))}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm font-bold text-emerald-400 focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          <div>
            <label className="text-xs font-bold text-slate-300 flex items-center gap-1 mb-1">
              <MapPin className="w-3.5 h-3.5 text-slate-400" />
              Khu Vực / Địa Điểm Sân (Tỉnh, Quận)
            </label>
            <input
              type="text"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="VD: Quận Bình Thạnh, TP. Hồ Chí Minh"
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl bg-slate-800 text-slate-300 text-xs font-bold hover:bg-slate-700 cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="flex-1 sm:flex-none px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm font-black transition cursor-pointer disabled:opacity-50 shadow-lg shadow-emerald-500/20"
            >
              {submitting ? 'Đang tạo...' : 'Tạo Câu Lạc Bộ'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
