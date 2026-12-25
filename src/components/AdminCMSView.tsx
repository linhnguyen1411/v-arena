import React, { useState, useEffect } from 'react';
import { useClub } from '../context/ClubContext.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { api } from '../services/api.ts';
import { 
  Settings, Building2, ShieldCheck, DollarSign, 
  Save, Plus, CheckCircle2, Lock, Copy, Check, Link2, Phone, AlertCircle, QrCode,
  Eye, EyeOff, Loader2, Globe
} from 'lucide-react';
import { ClubQrShareModal } from './ClubQrShareModal.tsx';

interface AdminCMSViewProps {
  onOpenNewClubModal: () => void;
  onOpenAdminLoginModal: () => void;
}

export const AdminCMSView: React.FC<AdminCMSViewProps> = ({
  onOpenNewClubModal,
  onOpenAdminLoginModal,
}) => {
  const { activeClub, refreshClubs, setActiveClub } = useClub();
  const { isAdminOfClub, getAuthTokenForClub, clearClubAdminSession } = useAuth();

  const isClubAdmin = activeClub ? isAdminOfClub(activeClub.id) : false;

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [description, setDescription] = useState('');
  const [location, setLocation] = useState('');
  const [defaultFee, setDefaultFee] = useState(20000);
  const [isPublic, setIsPublic] = useState(false);
  const [newViewPassword, setNewViewPassword] = useState('');
  const [showViewPassword, setShowViewPassword] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedSuccess, setSavedSuccess] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [copiedSlug, setCopiedSlug] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);

  useEffect(() => {
    if (activeClub) {
      setName(activeClub.name);
      setPhone(activeClub.phone || '');
      setDescription(activeClub.description || '');
      setLocation(activeClub.location || '');
      setDefaultFee(activeClub.defaultLossFeePerPlayer || 20000);
      setIsPublic(Boolean(activeClub.isPublic));
      setNewViewPassword('');
      setSaveError(null);
      setSavedSuccess(false);
    }
  }, [activeClub?.id]);

  useEffect(() => {
    if (!activeClub || !isClubAdmin) return;
    const token = getAuthTokenForClub(activeClub.id);
    if (!token) return;
    let cancelled = false;
    api
      .getClubAdmin(activeClub.id, token)
      .then((detail) => {
        if (cancelled) return;
        setName(detail.name || '');
        setPhone(detail.phone || '');
        setDescription(detail.description || '');
        setLocation(detail.location || '');
        setDefaultFee(detail.defaultLossFeePerPlayer || 20000);
        setIsPublic(Boolean(detail.isPublic));
      })
      .catch(() => {
        // Keep the values already shown from the public club payload.
      });
    return () => {
      cancelled = true;
    };
  }, [activeClub?.id, isClubAdmin, getAuthTokenForClub]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeClub) return;

    if (!isClubAdmin) {
      onOpenAdminLoginModal();
      return;
    }

    setSaveError(null);
    setSavedSuccess(false);

    if (!name.trim()) {
      setSaveError('Tên Câu Lạc Bộ không được để trống.');
      return;
    }

    if (saving) return;

    try {
      setSaving(true);
      const updated = await api.updateClub(
        activeClub.id,
        {
          name,
          phone,
          description,
          location,
          defaultLossFeePerPlayer: defaultFee,
          isPublic,
          ...(newViewPassword.trim() ? { viewPassword: newViewPassword.trim() } : {}),
        },
        getAuthTokenForClub(activeClub.id)
      );

      setPhone(updated.phone || '');
      setIsPublic(Boolean(updated.isPublic));
      setActiveClub(updated, false);
      setNewViewPassword('');
      setSavedSuccess(true);
      setTimeout(() => setSavedSuccess(false), 4000);
      await refreshClubs();
    } catch (err: any) {
      setSaveError(err.message || 'Không thể lưu cài đặt');
    } finally {
      setSaving(false);
    }
  };

  const handleCopyClubLink = () => {
    if (!activeClub) return;
    const url = `${window.location.origin}/${activeClub.slug}`;
    navigator.clipboard.writeText(url);
    setCopiedSlug(true);
    setTimeout(() => setCopiedSlug(false), 2500);
  };

  return (
    <div className="space-y-6">
      {/* Top Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-900 p-5 sm:p-6 rounded-2xl border border-slate-800">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Settings className="w-5 h-5 text-emerald-400" />
            <h1 className="text-xl sm:text-2xl font-extrabold text-white">
              Quản Trị Câu Lạc Bộ
            </h1>
          </div>
          <p className="text-xs text-slate-400">
            Cấu hình thông tin câu lạc bộ, mức phạt thua trận và quản lý quyền Admin
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenNewClubModal}
          className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs sm:text-sm shadow-md shadow-emerald-500/20 transition cursor-pointer self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          Tạo Nhanh CLB Mới
        </button>
      </div>

      {/* Club Admin Authentication Banner */}
      <div className={`p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
        isClubAdmin
          ? 'bg-emerald-950/30 border-emerald-500/40'
          : 'bg-amber-950/20 border-amber-500/30'
      }`}>
        <div className="flex items-center gap-3">
          {isClubAdmin ? (
            <ShieldCheck className="w-6 h-6 text-emerald-400 shrink-0" />
          ) : (
            <Lock className="w-6 h-6 text-amber-400 shrink-0" />
          )}
          <div>
            <div className="text-sm font-bold text-white">
              {isClubAdmin
                ? `Đang ở chế độ Admin (${activeClub?.adminUsername || 'Quản trị viên'})`
                : 'Bạn đang ở chế độ Xem (User thường)'}
            </div>
            <div className="text-xs text-slate-400">
              {isClubAdmin
                ? 'Bạn có toàn quyền xóa trận đấu, xóa sổ quỹ và chỉnh sửa cài đặt CLB.'
                : 'Chỉ Admin CLB đã đăng nhập mới có quyền xóa trận đấu, xóa sổ quỹ hoặc sửa cài đặt.'}
            </div>
          </div>
        </div>

        {activeClub && (
          isClubAdmin ? (
            <button
              type="button"
              onClick={() => clearClubAdminSession(activeClub.id)}
              className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold transition cursor-pointer self-start sm:self-auto shrink-0"
            >
              Đăng xuất Admin
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenAdminLoginModal}
              className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black transition cursor-pointer self-start sm:self-auto shrink-0"
            >
              Đăng nhập Admin CLB
            </button>
          )
        )}
      </div>

      {activeClub && (
        <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center shrink-0">
              <QrCode className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-bold text-white">Mã QR mời thành viên</div>
              <div className="text-xs text-slate-400">
                Mở mã QR hoặc chia sẻ link <span className="font-mono text-emerald-400">/{activeClub.slug}</span> để thành viên quét vào xem CLB tại sân.
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0 self-start sm:self-auto">
            <button
              type="button"
              onClick={handleCopyClubLink}
              className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
            >
              {copiedSlug ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedSlug ? 'Đã chép' : 'Sao chép link'}
            </button>
            <button
              type="button"
              onClick={() => setQrOpen(true)}
              className="px-3 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black flex items-center gap-1.5 transition cursor-pointer"
            >
              <QrCode className="w-4 h-4" />
              Mở QR & Chia sẻ
            </button>
          </div>
        </div>
      )}

      {savedSuccess && (
        <div className="p-4 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 flex items-center gap-3 animate-in fade-in">
          <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
          <span className="font-semibold text-sm">Đã lưu cài đặt câu lạc bộ thành công!</span>
        </div>
      )}

      {saveError && (
        <div className="p-4 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-300 flex items-center gap-3 animate-in fade-in">
          <AlertCircle className="w-5 h-5 text-rose-400 shrink-0" />
          <span className="font-semibold text-sm">{saveError}</span>
        </div>
      )}

      {/* Main Settings Form */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        
        {/* Left Column: Form */}
        <div className="lg:col-span-12 bg-slate-900 rounded-2xl border border-slate-800 p-5 sm:p-6 shadow-xl space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-800">
            <h3 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
              <Building2 className="w-5 h-5 text-emerald-400" />
              Thông Tin CLB: {activeClub?.name}
            </h3>

            {activeClub && (
              <button
                type="button"
                onClick={handleCopyClubLink}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-emerald-400 font-mono text-xs border border-slate-700 transition cursor-pointer self-start sm:self-auto"
              >
                <Link2 className="w-3.5 h-3.5" />
                <span>/{activeClub.slug}</span>
                {copiedSlug ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5 text-slate-400" />}
              </button>
            )}
          </div>

          <form onSubmit={handleSaveSettings} noValidate className="space-y-4">
            <fieldset disabled={saving} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="text-xs font-bold text-slate-400 block mb-1">
                  Tên Câu Lạc Bộ
                </label>
                <input
                  type="text"
                  disabled={!isClubAdmin}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-emerald-500 disabled:opacity-60"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-400 flex items-center gap-1 mb-1">
                  <Phone className="w-3.5 h-3.5" />
                  Số Điện Thoại Liên Hệ
                </label>
                <input
                  type="tel"
                  disabled={!isClubAdmin}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="Nhập số điện thoại liên hệ"
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-emerald-500 disabled:opacity-60"
                />
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-400 block mb-1">
                Địa Điểm Sân Tập & Lịch Sinh Hoạt
              </label>
              <input
                type="text"
                disabled={!isClubAdmin}
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="VD: Sân Cầu Lông Kỳ Hòa - Thứ 3, 5, 7 (18:00 - 21:00)"
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-emerald-500 disabled:opacity-60"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-slate-400 block mb-1">
                Giới Thiệu Câu Lạc Bộ
              </label>
              <textarea
                rows={2}
                disabled={!isClubAdmin}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Tôn chỉ hoạt động, giao lưu vui khỏe..."
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-emerald-500 disabled:opacity-60"
              />
            </div>

            {isClubAdmin && (
              <div>
                <label className="text-xs font-bold text-slate-400 flex items-center gap-1 mb-1">
                  <Lock className="w-3.5 h-3.5 text-amber-400" />
                  Đổi Mật Khẩu Xem CLB (Cho user vào /{activeClub?.slug})
                </label>
                <div className="relative">
                  <input
                    type={showViewPassword ? 'text' : 'password'}
                    name="clubViewPass"
                    autoComplete="new-password"
                    value={newViewPassword}
                    onChange={(e) => {
                      setNewViewPassword(e.target.value);
                      if (saveError) setSaveError(null);
                    }}
                    placeholder="Để trống nếu giữ nguyên mật khẩu hiện tại"
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl pl-3.5 pr-11 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowViewPassword((v) => !v)}
                    aria-label={showViewPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-white rounded-lg transition cursor-pointer"
                  >
                    {showViewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  Mật khẩu dành cho thành viên xem trang CLB — bắt buộc phải khác với mật khẩu Admin.
                </p>
              </div>
            )}

            {/* Chế Độ Công Khai */}
            <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!isClubAdmin}
                  checked={isPublic}
                  onChange={(e) => setIsPublic(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-emerald-500 cursor-pointer disabled:opacity-60"
                />
                <span>
                  <span className="text-sm font-bold text-white flex items-center gap-1.5">
                    <Globe className="w-4 h-4 text-emerald-400" />
                    Công khai trang giải đấu
                  </span>
                  <span className="block text-[11px] text-slate-400 mt-1">
                    Bật: khán giả xem lịch thi đấu, bảng xếp hạng, kết quả và bục vinh danh tại
                    /{activeClub?.slug} mà không cần nhập mật khẩu CLB. Tắt: giữ khóa bằng mật khẩu CLB như hiện tại.
                  </span>
                </span>
              </label>
            </div>

            {/* Mức Phạt Thua Trận */}
            <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
              <label className="text-xs font-bold uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
                <DollarSign className="w-4 h-4" />
                Mức Phạt Thua Trận Mặc Định (Vào Quỹ CLB)
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Mức phạt / Người thua</label>
                  <div className="relative">
                    <input
                      type="number"
                      step={5000}
                      disabled={!isClubAdmin}
                      value={defaultFee}
                      onChange={(e) => setDefaultFee(Number(e.target.value))}
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white font-bold pr-12 focus:outline-none focus:border-emerald-500 disabled:opacity-60"
                    />
                    <span className="absolute right-3 top-2 text-xs text-slate-400">VNĐ</span>
                  </div>
                </div>

                <div className="bg-slate-900 rounded-xl p-3 text-xs space-y-1 border border-slate-800">
                  <div className="text-slate-300">
                    Trận Đôi (2-2): <strong className="text-emerald-400">+{(defaultFee * 2).toLocaleString('vi-VN')} VNĐ</strong>
                  </div>
                  <div className="text-slate-300">
                    Trận Đơn (1-1): <strong className="text-emerald-400">+{defaultFee.toLocaleString('vi-VN')} VNĐ</strong>
                  </div>
                </div>
              </div>
            </div>

            {isClubAdmin ? (
              <button
                type="submit"
                disabled={saving}
                className="py-3 px-6 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-sm shadow-md shadow-emerald-500/20 transition flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                {saving ? 'Đang lưu...' : 'Lưu Thay Đổi Cài Đặt'}
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenAdminLoginModal}
                className="py-3 px-5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 font-bold text-xs flex items-center gap-2 transition cursor-pointer"
              >
                <Lock className="w-4 h-4" />
                Đăng nhập Admin để chỉnh sửa thông tin CLB
              </button>
            )}
            </fieldset>
          </form>
        </div>

      </div>

      {activeClub && (
        <ClubQrShareModal club={activeClub} isOpen={qrOpen} onClose={() => setQrOpen(false)} />
      )}
    </div>
  );
};
