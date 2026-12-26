import React, { useState, useEffect, useCallback } from 'react';
import { useClub } from '../context/ClubContext.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { api } from '../services/api.ts';
import {
  Settings, Building2, ShieldCheck, DollarSign,
  Save, Plus, CheckCircle2, Lock, Copy, Check, Link2, Phone, AlertCircle, QrCode,
  Eye, EyeOff, Loader2, Globe, Upload, Trash2, History, RefreshCw, User, KeyRound, X, MapPin
} from 'lucide-react';
import { ClubQrShareModal } from './ClubQrShareModal.tsx';
import { CLUB_REGION_SUGGESTIONS, CLUB_SPORT_OPTIONS, toClubSlug } from '../lib/club-form.ts';
import { compressClubLogo } from '../utils/imageUpload.ts';
import { getAuditActionLabel } from '../lib/audit-labels.ts';
import type { AuditLogRow, Club } from '../types/index.ts';

interface AdminCMSViewProps {
  onOpenNewClubModal: () => void;
  onOpenAdminLoginModal: () => void;
}

export const AdminCMSView: React.FC<AdminCMSViewProps> = ({
  onOpenNewClubModal,
  onOpenAdminLoginModal,
}) => {
  const { activeClub, refreshClubs, setActiveClub } = useClub();
  const { isAdminOfClub, getAuthTokenForClub, setClubAdminSession, clearClubAdminSession } = useAuth();

  const isClubAdmin = activeClub ? isAdminOfClub(activeClub.id) : false;
  const adminToken = activeClub ? getAuthTokenForClub(activeClub.id) : undefined;

  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [sport, setSport] = useState('Cầu lông');
  const [region, setRegion] = useState('');
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [logoUploading, setLogoUploading] = useState(false);
  const [logoError, setLogoError] = useState<string | null>(null);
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
  const [notice, setNotice] = useState<string | null>(null);
  const [copiedSlug, setCopiedSlug] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);

  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);

  const [credOpen, setCredOpen] = useState(false);
  const [adminUsername, setAdminUsername] = useState('');
  const [credCurrent, setCredCurrent] = useState('');
  const [credUsername, setCredUsername] = useState('');
  const [credPassword, setCredPassword] = useState('');
  const [credConfirm, setCredConfirm] = useState('');
  const [credShowPass, setCredShowPass] = useState(false);
  const [credSaving, setCredSaving] = useState(false);
  const [credError, setCredError] = useState<string | null>(null);

  const applyClubFields = (club: Club) => {
    setName(club.name || '');
    setSlug(club.slug || '');
    setSport(club.sport || 'Cầu lông');
    setRegion(club.region || '');
    setLogoUrl(club.logoUrl || null);
    setPhone(club.phone || '');
    setDescription(club.description || '');
    setLocation(club.location || '');
    setDefaultFee(club.defaultLossFeePerPlayer || 20000);
    setIsPublic(Boolean(club.isPublic));
  };

  useEffect(() => {
    if (activeClub) {
      applyClubFields(activeClub);
      setAdminUsername(activeClub.adminUsername || '');
      setNewViewPassword('');
      setSaveError(null);
      setLogoError(null);
      setSavedSuccess(false);
      setNotice(null);
    }
  }, [activeClub?.id]);

  useEffect(() => {
    if (!activeClub || !isClubAdmin || !adminToken) return;
    let cancelled = false;
    api
      .getClubAdmin(activeClub.id, adminToken)
      .then((detail) => {
        if (cancelled) return;
        applyClubFields(detail);
        if (detail.adminUsername) setAdminUsername(detail.adminUsername);
      })
      .catch(() => {
        // Keep the values already shown from the public club payload.
      });
    return () => {
      cancelled = true;
    };
  }, [activeClub?.id, isClubAdmin, adminToken]);

  const loadAuditLogs = useCallback(async () => {
    if (!activeClub || !isClubAdmin || !adminToken) {
      setAuditLogs([]);
      return;
    }
    setAuditLoading(true);
    setAuditError(null);
    try {
      const logs = await api.getClubAuditLogs(activeClub.id, adminToken, 30);
      setAuditLogs(logs);
    } catch (err: any) {
      setAuditError(err?.message || 'Không thể tải nhật ký hoạt động CLB');
    } finally {
      setAuditLoading(false);
    }
  }, [activeClub?.id, isClubAdmin, adminToken]);

  useEffect(() => {
    void loadAuditLogs();
  }, [loadAuditLogs]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeClub) return;

    if (!isClubAdmin) {
      onOpenAdminLoginModal();
      return;
    }

    setSaveError(null);
    setSavedSuccess(false);
    setNotice(null);

    if (!name.trim()) {
      setSaveError('Tên Câu Lạc Bộ không được để trống.');
      return;
    }

    if (logoError) {
      setSaveError('Logo CLB đang lỗi, vui lòng chọn ảnh khác hoặc xóa logo trước khi lưu.');
      return;
    }

    if (!Number.isFinite(defaultFee) || defaultFee < 0) {
      setSaveError('Mức phạt thua trận phải là số không âm.');
      return;
    }

    if (saving) return;

    const finalSlug = toClubSlug(slug.trim() || name);

    try {
      setSaving(true);
      const updated = await api.updateClub(
        activeClub.id,
        {
          name: name.trim(),
          slug: finalSlug || activeClub.slug,
          sport: sport.trim() || 'Cầu lông',
          region: region.trim(),
          logoUrl: logoUrl || null,
          phone: phone.trim(),
          description: description.trim(),
          location: location.trim(),
          defaultLossFeePerPlayer: defaultFee,
          isPublic,
          ...(newViewPassword.trim() ? { viewPassword: newViewPassword.trim() } : {}),
        },
        adminToken
      );

      applyClubFields(updated);
      setActiveClub(updated, updated.slug !== activeClub.slug);
      setNewViewPassword('');
      setSavedSuccess(true);
      setTimeout(() => setSavedSuccess(false), 4000);
      await refreshClubs();
      void loadAuditLogs();
    } catch (err: any) {
      setSaveError(err.message || 'Không thể lưu cài đặt');
    } finally {
      setSaving(false);
    }
  };

  const handleLogoFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    setLogoError(null);
    setLogoUploading(true);
    try {
      const dataUrl = await compressClubLogo(file);
      setLogoUrl(dataUrl);
    } catch (err: any) {
      setLogoError(err?.message || 'Không thể xử lý ảnh logo. Vui lòng chọn ảnh khác.');
    } finally {
      setLogoUploading(false);
    }
  };

  const handleCopyClubLink = () => {
    if (!activeClub) return;
    const url = `${window.location.origin}/${activeClub.slug}`;
    navigator.clipboard.writeText(url);
    setCopiedSlug(true);
    setTimeout(() => setCopiedSlug(false), 2500);
  };

  const openCredModal = () => {
    if (!activeClub) return;
    setCredCurrent('');
    setCredUsername(adminUsername || activeClub.adminUsername || '');
    setCredPassword('');
    setCredConfirm('');
    setCredShowPass(false);
    setCredError(null);
    setCredOpen(true);
  };

  const handleSaveCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeClub || credSaving) return;
    setCredError(null);

    const nextUsername = credUsername.trim();
    const newPassword = credPassword;
    const usernameChanged = nextUsername !== (adminUsername || activeClub.adminUsername || '');

    if (!credCurrent) {
      setCredError('Vui lòng nhập mật khẩu Admin hiện tại.');
      return;
    }
    if (!nextUsername) {
      setCredError('Tên đăng nhập Admin không được để trống.');
      return;
    }
    if (!usernameChanged && !newPassword) {
      setCredError('Nhập mật khẩu mới hoặc đổi tên đăng nhập để cập nhật tài khoản.');
      return;
    }
    if (newPassword) {
      if (newPassword.length < 8) {
        setCredError('Mật khẩu Admin mới phải có ít nhất 8 ký tự.');
        return;
      }
      if (newPassword !== credConfirm) {
        setCredError('Mật khẩu xác nhận không khớp.');
        return;
      }
    }

    try {
      setCredSaving(true);
      const res = await api.updateClubAdminCredentials(
        activeClub.id,
        {
          currentPassword: credCurrent,
          ...(usernameChanged ? { newUsername: nextUsername } : {}),
          ...(newPassword ? { newPassword } : {}),
        },
        adminToken
      );
      setClubAdminSession(
        res.club.id,
        res.club.adminUsername || nextUsername || adminUsername || 'admin',
        res.adminToken
      );
      setAdminUsername(res.club.adminUsername || nextUsername || adminUsername);
      applyClubFields(res.club);
      setActiveClub(res.club, false);
      setCredOpen(false);
      setNotice('Đã cập nhật tài khoản Admin. Phiên đăng nhập hiện tại vẫn được giữ.');
      await refreshClubs();
      void loadAuditLogs();
    } catch (err: any) {
      setCredError(err?.message || 'Không thể cập nhật tài khoản Admin');
    } finally {
      setCredSaving(false);
    }
  };

  const sportOptions =
    sport && !CLUB_SPORT_OPTIONS.includes(sport) ? [sport, ...CLUB_SPORT_OPTIONS] : CLUB_SPORT_OPTIONS;
  const slugPreview = toClubSlug(slug.trim() || name) || activeClub?.slug || '';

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
            Cấu hình thông tin, logo, mức phạt, tài khoản Admin và theo dõi nhật ký hoạt động CLB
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
                ? 'Bạn có toàn quyền sửa cài đặt CLB, đổi tài khoản Admin, sửa/xóa sổ quỹ, trận đấu và giải đấu.'
                : 'Chỉ Admin CLB đã đăng nhập mới có quyền xóa trận đấu, xóa sổ quỹ hoặc sửa cài đặt.'}
            </div>
          </div>
        </div>

        {activeClub && (
          isClubAdmin ? (
            <div className="flex items-center gap-2 self-start sm:self-auto shrink-0">
              <button
                type="button"
                onClick={openCredModal}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-emerald-300 text-xs font-bold transition cursor-pointer flex items-center gap-1.5"
              >
                <KeyRound className="w-3.5 h-3.5" />
                Đổi tài khoản Admin
              </button>
              <button
                type="button"
                onClick={() => clearClubAdminSession(activeClub.id)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold transition cursor-pointer"
              >
                Đăng xuất Admin
              </button>
            </div>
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

      {notice && (
        <div className="p-4 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 flex items-center justify-between gap-3 animate-in fade-in">
          <div className="flex items-center gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
            <span className="font-semibold text-sm">{notice}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="p-1 rounded-lg hover:bg-emerald-500/15 text-emerald-300 transition cursor-pointer"
            aria-label="Đóng thông báo"
          >
            <X className="w-4 h-4" />
          </button>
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

            {/* Logo */}
            <div className="p-4 rounded-xl bg-slate-950 border border-slate-800">
              <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                <div className="w-20 h-20 rounded-2xl bg-slate-900 border border-slate-700 overflow-hidden flex items-center justify-center shrink-0">
                  {logoUrl ? (
                    <img src={logoUrl} alt="Logo CLB" className="w-full h-full object-cover" />
                  ) : (
                    <Building2 className="w-8 h-8 text-slate-500" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-bold text-white">Logo Câu Lạc Bộ</div>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Ảnh JPG, PNG hoặc WebP, tối đa 5 MB. Ảnh được cắt vuông và nén tự động trước khi lưu.
                  </p>
                  {isClubAdmin && (
                    <div className="flex flex-wrap items-center gap-2 mt-2.5">
                      <label className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                        logoUploading
                          ? 'bg-slate-800 text-slate-400 cursor-wait'
                          : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                      }`}>
                        {logoUploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                        {logoUploading ? 'Đang xử lý ảnh...' : logoUrl ? 'Đổi logo' : 'Tải logo lên'}
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          className="hidden"
                          disabled={logoUploading}
                          onChange={handleLogoFile}
                        />
                      </label>
                      {logoUrl && !logoUploading && (
                        <button
                          type="button"
                          onClick={() => {
                            setLogoUrl(null);
                            setLogoError(null);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 text-xs font-bold transition cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Xóa logo
                        </button>
                      )}
                    </div>
                  )}
                  {logoError && (
                    <div className="mt-2 text-xs text-rose-300 flex items-center gap-1.5">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>{logoError}</span>
                    </div>
                  )}
                </div>
              </div>
            </div>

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
                <label className="text-xs font-bold text-slate-400 block mb-1">
                  Đường Dẫn (Slug)
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 text-sm">/</span>
                  <input
                    type="text"
                    disabled={!isClubAdmin}
                    value={slug}
                    onChange={(e) => setSlug(e.target.value)}
                    placeholder="ten-clb"
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl pl-6 pr-3.5 py-2.5 text-sm text-white font-mono focus:outline-none focus:border-emerald-500 disabled:opacity-60"
                  />
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  Link công khai: <span className="font-mono text-emerald-400">/{slugPreview || 'ten-clb'}</span>
                  {slugPreview && activeClub && slugPreview !== activeClub.slug && (
                    <span className="text-amber-400"> · sẽ đổi đường dẫn cũ</span>
                  )}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="text-xs font-bold text-slate-400 block mb-1">
                  Môn Thể Thao
                </label>
                <select
                  disabled={!isClubAdmin}
                  value={sport}
                  onChange={(e) => setSport(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-emerald-500 disabled:opacity-60"
                >
                  {sportOptions.map((option) => (
                    <option key={option} value={option}>{option}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-400 flex items-center gap-1 mb-1">
                  <MapPin className="w-3.5 h-3.5" />
                  Khu Vực / Tỉnh Thành
                </label>
                <input
                  type="text"
                  list="club-region-suggestions"
                  disabled={!isClubAdmin}
                  value={region}
                  onChange={(e) => setRegion(e.target.value)}
                  placeholder="VD: TP. Hồ Chí Minh"
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-emerald-500 disabled:opacity-60"
                />
                <datalist id="club-region-suggestions">
                  {CLUB_REGION_SUGGESTIONS.map((item) => (
                    <option key={item} value={item} />
                  ))}
                </datalist>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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
                  Đổi Mật Khẩu Xem CLB (Cho user vào /{slugPreview || activeClub?.slug})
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
                    /{slugPreview || activeClub?.slug} mà không cần nhập mật khẩu CLB. Tắt: giữ khóa bằng mật khẩu CLB như hiện tại.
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
                      min={0}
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
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="submit"
                  disabled={saving}
                  className="py-3 px-6 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-sm shadow-md shadow-emerald-500/20 transition flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  {saving ? 'Đang lưu...' : 'Lưu Thay Đổi Cài Đặt'}
                </button>
              </div>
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

      {/* Audit Log */}
      {activeClub && isClubAdmin && (
        <div className="bg-slate-900 rounded-2xl border border-slate-800 p-5 sm:p-6 shadow-xl space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
                <History className="w-5 h-5 text-emerald-400" />
                Nhật Ký Hoạt Động Gần Đây
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                30 thao tác gần nhất của Admin và Super Admin trên câu lạc bộ này.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadAuditLogs()}
              disabled={auditLoading}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-bold transition cursor-pointer disabled:opacity-50 self-start sm:self-auto"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${auditLoading ? 'animate-spin' : ''}`} />
              Làm mới
            </button>
          </div>

          {auditError && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{auditError}</span>
            </div>
          )}

          {!auditError && !auditLoading && auditLogs.length === 0 && (
            <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-400">
              Chưa có hoạt động nào được ghi nhận cho câu lạc bộ này.
            </div>
          )}

          {auditLogs.length > 0 && (
            <div className="divide-y divide-slate-800 rounded-xl border border-slate-800 overflow-hidden">
              {auditLogs.map((log) => (
                <div key={log.id} className="p-3.5 bg-slate-950/60 hover:bg-slate-950 transition">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-bold text-white">
                      {getAuditActionLabel(log.action)}
                    </span>
                    <span className="text-[11px] text-slate-500 font-mono">
                      {log.createdAt ? new Date(log.createdAt).toLocaleString('vi-VN') : ''}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
                    <span className="inline-flex items-center gap-1">
                      <User className="w-3 h-3" />
                      {log.actor}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 font-semibold">
                      {log.role}
                    </span>
                    {log.details && (
                      <span className="font-mono text-slate-500 break-all">{log.details}</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeClub && (
        <ClubQrShareModal club={activeClub} isOpen={qrOpen} onClose={() => setQrOpen(false)} />
      )}

      {/* Change Admin Credentials Modal */}
      {credOpen && activeClub && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <KeyRound className="w-5 h-5 text-emerald-400" />
                <h3 className="text-base font-bold text-white">Đổi Tài Khoản Admin</h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!credSaving) setCredOpen(false);
                }}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
                aria-label="Đóng"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveCredentials} noValidate className="p-5 space-y-4">
              {credError && (
                <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs font-semibold flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{credError}</span>
                </div>
              )}

              <div>
                <label className="text-xs font-bold text-slate-400 block mb-1">
                  Mật khẩu Admin hiện tại
                </label>
                <input
                  type="password"
                  autoComplete="current-password"
                  value={credCurrent}
                  onChange={(e) => {
                    setCredCurrent(e.target.value);
                    if (credError) setCredError(null);
                  }}
                  placeholder="Nhập mật khẩu Admin đang dùng"
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-400 block mb-1">
                  Tên đăng nhập Admin
                </label>
                <input
                  type="text"
                  autoComplete="username"
                  value={credUsername}
                  onChange={(e) => {
                    setCredUsername(e.target.value);
                    if (credError) setCredError(null);
                  }}
                  placeholder="admin"
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-400 block mb-1">
                    Mật khẩu mới
                  </label>
                  <div className="relative">
                    <input
                      type={credShowPass ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={credPassword}
                      onChange={(e) => {
                        setCredPassword(e.target.value);
                        if (credError) setCredError(null);
                      }}
                      placeholder="Tối thiểu 8 ký tự"
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl pl-3.5 pr-10 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                    />
                    <button
                      type="button"
                      onClick={() => setCredShowPass((v) => !v)}
                      aria-label={credShowPass ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-white rounded-lg transition cursor-pointer"
                    >
                      {credShowPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-400 block mb-1">
                    Nhập lại mật khẩu mới
                  </label>
                  <input
                    type={credShowPass ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={credConfirm}
                    onChange={(e) => {
                      setCredConfirm(e.target.value);
                      if (credError) setCredError(null);
                    }}
                    placeholder="Xác nhận mật khẩu mới"
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              <p className="text-[11px] text-slate-500">
                Để trống mật khẩu mới nếu chỉ muốn đổi tên đăng nhập. Mật khẩu Admin phải khác mật khẩu xem của CLB.
                Sau khi đổi, phiên Admin hiện tại vẫn tiếp tục hoạt động.
              </p>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setCredOpen(false)}
                  disabled={credSaving}
                  className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold transition cursor-pointer disabled:opacity-50"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={credSaving}
                  className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black transition cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                >
                  {credSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  {credSaving ? 'Đang lưu...' : 'Lưu tài khoản'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
