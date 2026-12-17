import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext.tsx';
import { useClub } from '../context/ClubContext.tsx';
import { api } from '../services/api.ts';
import { BrandLogo } from './BrandLogo.tsx';
import { ClubCreateFields } from './ClubCreateFields.tsx';
import { AuditLogRow, SuperClubRow, SuperOverview } from '../types/index.ts';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  CircleDollarSign,
  Eye,
  EyeOff,
  History,
  Home,
  KeyRound,
  Loader2,
  LogIn,
  LogOut,
  PlusCircle,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Trophy,
  Users,
  Wallet,
  Zap,
} from 'lucide-react';
import {
  ClubCreateFormValues,
  buildClubCreatePayload,
  emptyClubCreateForm,
  validateClubCreateForm,
} from '../lib/club-form.ts';

const formatMoney = (value: number) => `${Math.round(value).toLocaleString('vi-VN')}đ`;

const formatDateTime = (value: string) => {
  try {
    return new Date(value).toLocaleString('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return value;
  }
};

const AUDIT_ACTION_LABELS: Record<string, string> = {
  super_login: 'Đăng nhập Super Admin',
  super_view_club: 'Xem trang CLB',
  super_impersonate_club: 'Vào CLB với quyền Admin',
  super_create_club: 'Tạo CLB mới',
  super_update_club_credentials: 'Cập nhật tài khoản CLB',
  super_delete_club: 'Xóa CLB',
};

export const SuperAdminView: React.FC = () => {
  const { superSession, setSuperSession, clearSuperSession, setClubAdminSession } = useAuth();
  const { setActiveClub, goHome, refreshClubs } = useClub();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);

  const [overview, setOverview] = useState<SuperOverview | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const [showCreate, setShowCreate] = useState(false);
  const [createForm, setCreateForm] = useState<ClubCreateFormValues>(() => emptyClubCreateForm());
  const [createShowViewPass, setCreateShowViewPass] = useState(false);
  const [createSlugError, setCreateSlugError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [credClub, setCredClub] = useState<SuperClubRow | null>(null);
  const [credForm, setCredForm] = useState({ adminUsername: '', adminPassword: '', viewPassword: '' });
  const [credError, setCredError] = useState<string | null>(null);
  const [credSaving, setCredSaving] = useState(false);

  const [impersonateTarget, setImpersonateTarget] = useState<SuperClubRow | null>(null);
  const [impersonating, setImpersonating] = useState(false);
  const [impersonateError, setImpersonateError] = useState<string | null>(null);
  const [viewingClubId, setViewingClubId] = useState<number | null>(null);

  const [deleteClubTarget, setDeleteClubTarget] = useState<SuperClubRow | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [pwForm, setPwForm] = useState({ current: '', next: '', confirm: '' });
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwSaving, setPwSaving] = useState(false);

  const token = superSession?.token;

  const flash = (type: 'success' | 'error', message: string) => {
    setNotice({ type, message });
  };

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const loadAuditLogs = useCallback(async (authToken: string) => {
    try {
      const logs = await api.superAuditLogs(authToken);
      setAuditLogs(logs);
    } catch {
      // Audit log panel is informational; overview load surfaces auth errors.
    }
  }, []);

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setLoadError(null);
    try {
      const data = await api.superOverview(token);
      setOverview(data);
      await loadAuditLogs(token);
    } catch (err: any) {
      if (err?.status === 401 || err?.status === 403) {
        clearSuperSession();
        setLoginError('Phiên đăng nhập Super Admin đã hết hạn. Vui lòng đăng nhập lại.');
      } else {
        setLoadError(err?.message || 'Không thể tải dữ liệu hệ thống');
      }
    } finally {
      setLoading(false);
    }
  }, [token, clearSuperSession, loadAuditLogs]);

  useEffect(() => {
    if (token) load();
  }, [token, load]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    setLoggingIn(true);
    try {
      const data = await api.superLogin(username.trim(), password);
      setSuperSession(data.username, data.superToken);
      setPassword('');
    } catch (err: any) {
      setLoginError(err?.message || 'Đăng nhập thất bại');
    } finally {
      setLoggingIn(false);
    }
  };

  const handleLogout = () => {
    clearSuperSession();
    setOverview(null);
    setAuditLogs([]);
    setUsername('');
    setPassword('');
    setShowPassword(false);
    setNotice(null);
  };

  const resetCreateForm = () => {
    setCreateForm(emptyClubCreateForm());
    setCreateShowViewPass(false);
    setCreateSlugError(null);
    setCreateError(null);
  };

  const handleCreateClub = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || creating) return;
    setCreateError(null);
    setCreateSlugError(null);
    const validation = validateClubCreateForm(
      createForm,
      (overview?.clubs ?? []).map((club) => club.slug)
    );
    if (validation.message) {
      setCreateError(validation.message);
      return;
    }
    if (validation.slugError) {
      setCreateSlugError(validation.slugError);
      return;
    }

    setCreating(true);
    try {
      const club = await api.superCreateClub(token, buildClubCreatePayload(createForm));
      resetCreateForm();
      setShowCreate(false);
      flash('success', `Đã tạo CLB ${club.name} (/${club.slug})`);
      await Promise.all([load(), refreshClubs()]);
    } catch (err: any) {
      const message = err?.message || 'Không thể tạo CLB';
      if (/slug/i.test(message)) {
        setCreateSlugError(message);
      } else {
        setCreateError(message);
      }
    } finally {
      setCreating(false);
    }
  };

  const openCredentials = (club: SuperClubRow) => {
    setCredClub(club);
    setCredForm({ adminUsername: club.adminUsername || '', adminPassword: '', viewPassword: '' });
    setCredError(null);
  };

  const handleSaveCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !credClub) return;
    setCredError(null);
    setCredSaving(true);
    try {
      await api.superUpdateClubCredentials(token, credClub.id, {
        adminUsername: credForm.adminUsername.trim() || undefined,
        adminPassword: credForm.adminPassword.trim() || undefined,
        viewPassword: credForm.viewPassword.trim() || undefined,
      });
      flash('success', `Đã cập nhật tài khoản cho CLB ${credClub.name}`);
      setCredClub(null);
      await load();
    } catch (err: any) {
      setCredError(err?.message || 'Không thể cập nhật tài khoản CLB');
    } finally {
      setCredSaving(false);
    }
  };

  const openImpersonateConfirm = (club: SuperClubRow) => {
    setImpersonateTarget(club);
    setImpersonateError(null);
  };

  const handleConfirmImpersonate = async () => {
    if (!token || !impersonateTarget || impersonating) return;
    setImpersonateError(null);
    setImpersonating(true);
    try {
      const data = await api.superImpersonate(token, impersonateTarget.id);
      setClubAdminSession(
        data.club.id,
        data.club.adminUsername || superSession?.username || 'super-admin',
        data.adminToken
      );
      const targetClub = data.club;
      setImpersonateTarget(null);
      setActiveClub(targetClub, true);
    } catch (err: any) {
      setImpersonateError(err?.message || 'Không thể đăng nhập vào CLB');
    } finally {
      setImpersonating(false);
    }
  };

  const handleViewClubPage = async (club: SuperClubRow) => {
    if (!token || viewingClubId) return;
    setViewingClubId(club.id);
    try {
      await api.superAccessLog(token, club.id, 'view');
      setActiveClub(club, true);
    } catch (err: any) {
      flash('error', err?.message || 'Không thể mở trang CLB');
    } finally {
      setViewingClubId(null);
    }
  };

  const handleDeleteClub = async () => {
    if (!token || !deleteClubTarget) return;
    if (deleteConfirmText.trim().toLowerCase() !== deleteClubTarget.slug.toLowerCase()) return;
    setDeleteError(null);
    setDeleting(true);
    try {
      await api.superDeleteClub(token, deleteClubTarget.id);
      flash('success', `Đã xóa CLB ${deleteClubTarget.name} và toàn bộ dữ liệu liên quan`);
      setDeleteClubTarget(null);
      setDeleteConfirmText('');
      await Promise.all([load(), refreshClubs()]);
    } catch (err: any) {
      setDeleteError(err?.message || 'Không thể xóa CLB');
    } finally {
      setDeleting(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setPwError(null);
    if (pwForm.next !== pwForm.confirm) {
      setPwError('Mật khẩu mới nhập lại không khớp');
      return;
    }
    setPwSaving(true);
    try {
      await api.superChangePassword(token, pwForm.current, pwForm.next);
      setShowPasswordModal(false);
      setPwForm({ current: '', next: '', confirm: '' });
      flash('success', 'Đã đổi mật khẩu Super Admin');
    } catch (err: any) {
      setPwError(err?.message || 'Không thể đổi mật khẩu');
    } finally {
      setPwSaving(false);
    }
  };

  if (!superSession) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
        <header className="border-b border-slate-800/80 bg-slate-950/80">
          <div className="max-w-6xl mx-auto px-4 py-3 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <BrandLogo size="sm" showWordmark={false} />
              <div>
                <div className="text-[10px] font-bold uppercase tracking-[0.25em] text-emerald-400">V-ARENA</div>
                <div className="text-sm font-extrabold text-white">Super Admin Console</div>
              </div>
            </div>
            <button
              type="button"
              onClick={goHome}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-[11px] font-bold text-slate-300 hover:text-white transition cursor-pointer"
            >
              <Home className="w-3.5 h-3.5" />
              Trang chủ
            </button>
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center p-4">
          <div className="w-full max-w-md space-y-5">
            <div className="text-center space-y-2">
              <div className="w-14 h-14 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center mx-auto">
                <ShieldCheck className="w-7 h-7" />
              </div>
              <h1 className="font-display text-2xl font-extrabold uppercase text-white">Quản Trị Toàn Hệ Thống</h1>
              <p className="text-xs text-slate-400">
                Khu vực dành riêng cho Super Admin. Mọi thao tác tại đây ảnh hưởng đến toàn bộ câu lạc bộ trên V-ARENA.
              </p>
            </div>

            <form
              onSubmit={handleLogin}
              autoComplete="off"
              className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4 shadow-2xl"
            >
              <div className="space-y-1.5">
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Tài khoản</label>
                <input
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  name="varena-super-id"
                  autoComplete="off"
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white placeholder:text-slate-600 focus:outline-none focus:border-emerald-500"
                  placeholder="Tài khoản Super Admin"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Mật khẩu</label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    name="varena-super-pass"
                    autoComplete="new-password"
                    className="w-full px-3 py-2.5 pr-10 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white placeholder:text-slate-600 focus:outline-none focus:border-emerald-500"
                    placeholder="Nhập mật khẩu"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-white cursor-pointer"
                    title={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {loginError && (
                <div className="flex items-start gap-2 px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{loginError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={loggingIn || !username.trim() || !password}
                className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 disabled:cursor-not-allowed text-slate-950 text-xs font-black flex items-center justify-center gap-2 transition cursor-pointer"
              >
                {loggingIn ? <Loader2 className="w-4 h-4 animate-spin" /> : <LogIn className="w-4 h-4" />}
                Đăng Nhập Super Admin
              </button>
            </form>

            <p className="text-center text-[10px] text-slate-600">
              Chỉ tài khoản Super Admin được cấp phép mới truy cập được khu vực này.
            </p>
          </div>
        </main>
      </div>
    );
  }

  const totals = overview?.totals;
  const clubs = overview?.clubs ?? [];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      <header className="sticky top-0 z-40 bg-slate-950/95 backdrop-blur-md border-b border-slate-800/80">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 py-2.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <BrandLogo size="sm" showWordmark={false} />
            <div className="min-w-0">
              <div className="text-[9px] font-bold uppercase tracking-[0.25em] text-emerald-400">V-ARENA</div>
              <div className="text-sm font-extrabold text-white truncate">Super Admin Console</div>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-[11px] font-bold">
              <ShieldCheck className="w-3.5 h-3.5" />
              {superSession.username}
            </span>
            <button
              type="button"
              onClick={() => {
                setPwForm({ current: '', next: '', confirm: '' });
                setPwError(null);
                setShowPasswordModal(true);
              }}
              className="p-2 sm:px-2.5 sm:py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 text-[11px] font-bold flex items-center gap-1.5 transition cursor-pointer"
              title="Đổi mật khẩu Super Admin"
            >
              <KeyRound className="w-3.5 h-3.5 text-amber-400" />
              <span className="hidden md:inline">Đổi mật khẩu</span>
            </button>
            <button
              type="button"
              onClick={goHome}
              className="p-2 sm:px-2.5 sm:py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 text-[11px] font-bold flex items-center gap-1.5 transition cursor-pointer"
              title="Về trang chủ"
            >
              <Home className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Trang chủ</span>
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="p-2 sm:px-2.5 sm:py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-300 text-[11px] font-bold flex items-center gap-1.5 transition cursor-pointer"
              title="Đăng xuất Super Admin"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Đăng xuất</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 py-5 space-y-5 pb-24">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <h1 className="font-display text-xl sm:text-2xl font-extrabold uppercase text-white">Tổng Quan Hệ Thống</h1>
            <p className="text-xs text-slate-400 mt-0.5">Quản trị toàn diện mọi câu lạc bộ, dữ liệu và tài khoản trên V-ARENA.</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (showCreate) {
                  resetCreateForm();
                  setShowCreate(false);
                } else {
                  resetCreateForm();
                  setShowCreate(true);
                }
              }}
              className="px-3 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black flex items-center gap-1.5 transition cursor-pointer"
            >
              <PlusCircle className="w-4 h-4" />
              Tạo CLB
            </button>
            <button
              type="button"
              onClick={load}
              disabled={loading}
              className="px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-bold flex items-center gap-1.5 transition disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              Làm mới
            </button>
          </div>
        </div>

        {loadError && (
          <div className="flex items-start gap-2 px-3 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{loadError}</span>
          </div>
        )}

        {/* KPI cards */}
        <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-2.5">
          {[
            { label: 'Câu lạc bộ', value: totals?.clubCount ?? 0, icon: Building2, color: 'text-emerald-400' },
            { label: 'Vợt thủ', value: totals?.memberCount ?? 0, icon: Users, color: 'text-sky-400' },
            { label: 'Trận đấu', value: totals?.matchCount ?? 0, icon: Zap, color: 'text-amber-400' },
            { label: 'Giải đấu', value: totals?.tournamentCount ?? 0, icon: Trophy, color: 'text-fuchsia-400' },
            {
              label: 'Quỹ toàn hệ thống',
              value: formatMoney(totals?.balance ?? 0),
              icon: Wallet,
              color: (totals?.balance ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400',
            },
            {
              label: 'Quỹ phạt đã thu',
              value: formatMoney(totals?.matchFundCollected ?? 0),
              icon: CircleDollarSign,
              color: 'text-emerald-400',
            },
          ].map((card) => {
            const Icon = card.icon;
            return (
              <div key={card.label} className="rounded-2xl bg-slate-900 border border-slate-800 p-3">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{card.label}</span>
                  <Icon className={`w-4 h-4 ${card.color}`} />
                </div>
                <div className={`mt-1.5 text-lg font-black leading-tight ${card.color}`}>{card.value}</div>
              </div>
            );
          })}
        </div>

        {/* Create club panel (shared schema/validation with the public New Club modal) */}
        {showCreate && (
          <form
            onSubmit={handleCreateClub}
            noValidate
            autoComplete="off"
            className="rounded-2xl bg-slate-900 border border-emerald-500/30 p-4 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
                <PlusCircle className="w-4 h-4 text-emerald-400" />
                Tạo Câu Lạc Bộ Mới
              </h2>
              <button
                type="button"
                onClick={() => {
                  resetCreateForm();
                  setShowCreate(false);
                }}
                className="text-[11px] font-bold text-slate-400 hover:text-white cursor-pointer"
              >
                Đóng
              </button>
            </div>

            <div className="max-w-3xl">
              <ClubCreateFields
                values={createForm}
                onChange={(next) => {
                  setCreateForm(next);
                  setCreateError(null);
                  setCreateSlugError(null);
                }}
                slugError={createSlugError}
                idPrefix="super-club"
                showViewPassword={createShowViewPass}
                onToggleViewPassword={() => setCreateShowViewPass((visible) => !visible)}
              />
            </div>

            {createError && (
              <div className="flex items-start gap-2 px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{createError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={creating}
              className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 text-xs font-black flex items-center gap-1.5 transition cursor-pointer"
            >
              {creating ? <Loader2 className="w-4 h-4 animate-spin" /> : <PlusCircle className="w-4 h-4" />}
              Xác nhận tạo CLB
            </button>
          </form>
        )}

        <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
          {/* Clubs */}
          <section className="xl:col-span-2 space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
                <Building2 className="w-4 h-4 text-emerald-400" />
                Câu Lạc Bộ ({clubs.length})
              </h2>
              {loading && <Loader2 className="w-4 h-4 text-slate-500 animate-spin" />}
            </div>

            {!clubs.length && !loading && (
              <div className="rounded-2xl border border-dashed border-slate-800 p-8 text-center text-xs text-slate-500">
                Chưa có câu lạc bộ nào trên hệ thống.
              </div>
            )}

            <div className="space-y-2.5">
              {clubs.map((club) => (
                <div key={club.id} className="rounded-2xl bg-slate-900 border border-slate-800 p-3.5 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-sm font-extrabold text-white truncate">{club.name}</h3>
                        <span className="text-[11px] font-mono text-emerald-400">/{club.slug}</span>
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5 truncate">
                        Admin: <span className="text-slate-200 font-semibold">{club.adminUsername || '—'}</span>
                        {club.sport ? ` · ${club.sport}` : ''}
                        {club.region ? ` · ${club.region}` : ''}
                        {club.location ? ` · ${club.location}` : ''}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className={`text-sm font-black ${club.balance >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {formatMoney(club.balance)}
                      </div>
                      <div className="text-[10px] text-slate-500">số dư quỹ</div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                    {[
                      { label: 'Vợt thủ', value: club.memberCount },
                      { label: 'Trận', value: club.matchCount },
                      { label: 'Giải', value: club.tournamentCount },
                      { label: 'Thu / Chi', value: `${formatMoney(club.totalIncome)} / ${formatMoney(club.totalExpense)}` },
                    ].map((stat) => (
                      <div key={stat.label} className="rounded-xl bg-slate-950/60 border border-slate-800/80 py-1.5 px-2">
                        <div className="text-[10px] uppercase tracking-wider text-slate-500">{stat.label}</div>
                        <div className="text-[11px] font-bold text-slate-200 truncate">{stat.value}</div>
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => openImpersonateConfirm(club)}
                      className="px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-[11px] font-bold flex items-center gap-1 transition cursor-pointer"
                    >
                      <LogIn className="w-3.5 h-3.5" />
                      Vào CLB
                    </button>
                    <button
                      type="button"
                      onClick={() => handleViewClubPage(club)}
                      disabled={viewingClubId === club.id}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[11px] font-bold flex items-center gap-1 transition cursor-pointer disabled:opacity-50"
                    >
                      {viewingClubId === club.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Building2 className="w-3.5 h-3.5" />
                      )}
                      Xem trang
                    </button>
                    <button
                      type="button"
                      onClick={() => openCredentials(club)}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[11px] font-bold flex items-center gap-1 transition cursor-pointer"
                    >
                      <KeyRound className="w-3.5 h-3.5 text-amber-400" />
                      Tài khoản
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDeleteClubTarget(club);
                        setDeleteConfirmText('');
                        setDeleteError(null);
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-300 text-[11px] font-bold flex items-center gap-1 transition cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Xóa CLB
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Recent activity */}
          <section className="space-y-3">
            <div className="rounded-2xl bg-slate-900 border border-slate-800 p-3.5">
              <h2 className="text-xs font-extrabold text-white flex items-center gap-2 mb-2">
                <Zap className="w-4 h-4 text-amber-400" />
                Trận Đấu Gần Đây
              </h2>
              <div className="space-y-1.5">
                {(overview?.recentMatches ?? []).map((match) => (
                  <div key={match.id} className="rounded-xl bg-slate-950/60 border border-slate-800/80 px-2.5 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-bold text-emerald-400 truncate">{match.clubName}</span>
                      <span className="text-[10px] text-slate-500 shrink-0">{formatDateTime(match.playedAt)}</span>
                    </div>
                    <div className="text-[11px] text-slate-200 mt-0.5 truncate">
                      {match.team1Name} <span className="text-slate-500">vs</span> {match.team2Name}
                    </div>
                    <div className="text-[10px] text-slate-400 mt-0.5">
                      Tỉ số: <span className="font-mono text-slate-300">{match.detailScore}</span> · Thắng:{' '}
                      <span className="font-bold text-amber-400">
                        {match.winnerTeam === 1 ? match.team1Name : match.team2Name}
                      </span>
                    </div>
                  </div>
                ))}
                {!overview?.recentMatches?.length && <p className="text-[11px] text-slate-500">Chưa có trận đấu.</p>}
              </div>
            </div>

            <div className="rounded-2xl bg-slate-900 border border-slate-800 p-3.5">
              <h2 className="text-xs font-extrabold text-white flex items-center gap-2 mb-2">
                <CircleDollarSign className="w-4 h-4 text-emerald-400" />
                Giao Dịch Quỹ Gần Đây
              </h2>
              <div className="space-y-1.5">
                {(overview?.recentTransactions ?? []).map((tx) => (
                  <div key={tx.id} className="rounded-xl bg-slate-950/60 border border-slate-800/80 px-2.5 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-bold text-emerald-400 truncate">{tx.clubName}</span>
                      <span
                        className={`text-[11px] font-black shrink-0 ${
                          tx.category === 'income' ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {tx.category === 'income' ? '+' : '-'}
                        {formatMoney(tx.amount)}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-200 mt-0.5 truncate">{tx.description}</div>
                    <div className="text-[10px] text-slate-500 mt-0.5">{tx.date}</div>
                  </div>
                ))}
                {!overview?.recentTransactions?.length && <p className="text-[11px] text-slate-500">Chưa có giao dịch.</p>}
              </div>
            </div>

            <div className="rounded-2xl bg-slate-900 border border-slate-800 p-3.5">
              <h2 className="text-xs font-extrabold text-white flex items-center gap-2 mb-2">
                <History className="w-4 h-4 text-sky-400" />
                Nhật Ký Truy Cập
              </h2>
              <div className="space-y-1.5 max-h-80 overflow-y-auto pr-1">
                {auditLogs.map((log) => (
                  <div key={log.id} className="rounded-xl bg-slate-950/60 border border-slate-800/80 px-2.5 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-slate-200 truncate">
                        {AUDIT_ACTION_LABELS[log.action] || log.action}
                      </span>
                      <span className="text-[10px] text-slate-500 shrink-0">{formatDateTime(log.createdAt)}</span>
                    </div>
                    <div className="text-[10px] text-slate-400 mt-0.5 truncate">
                      {log.actor} ({log.role})
                      {log.clubId ? ` · CLB #${log.clubId}` : ''}
                      {log.details ? ` · ${log.details}` : ''}
                    </div>
                  </div>
                ))}
                {!auditLogs.length && <p className="text-[11px] text-slate-500">Chưa có nhật ký truy cập.</p>}
              </div>
            </div>
          </section>
        </div>
      </main>

      {/* Impersonate confirmation modal */}
      {impersonateTarget && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-slate-900 border border-emerald-500/40 rounded-2xl p-5 space-y-3 shadow-2xl">
            <div className="flex items-center gap-2">
              <LogIn className="w-5 h-5 text-emerald-400" />
              <h3 className="text-sm font-extrabold text-white">Vào CLB {impersonateTarget.name}</h3>
            </div>
            <p className="text-xs text-slate-300">
              Bạn sẽ đăng nhập với quyền <strong className="text-emerald-300">Admin CLB</strong> và có toàn quyền
              thêm/sửa/xóa dữ liệu của CLB này. Thao tác sẽ được ghi vào nhật ký truy cập.
            </p>

            {impersonateError && (
              <div className="flex items-start gap-2 px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{impersonateError}</span>
              </div>
            )}

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setImpersonateTarget(null)}
                disabled={impersonating}
                className="flex-1 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold transition cursor-pointer disabled:opacity-50"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleConfirmImpersonate}
                disabled={impersonating}
                className="flex-1 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 text-xs font-black flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                {impersonating ? <Loader2 className="w-4 h-4 animate-spin" /> : <LogIn className="w-4 h-4" />}
                Vào CLB
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Credentials modal */}
      {credClub && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveCredentials}
            autoComplete="off"
            className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3 shadow-2xl"
          >
            <div className="flex items-center gap-2">
              <KeyRound className="w-5 h-5 text-amber-400" />
              <h3 className="text-sm font-extrabold text-white">Tài khoản CLB: {credClub.name}</h3>
            </div>
            <p className="text-[11px] text-slate-400">Để trống ô nào nếu không muốn thay đổi giá trị đó.</p>

            <label className="space-y-1 block">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">ID đăng nhập Admin</span>
              <input
                value={credForm.adminUsername}
                onChange={(e) => setCredForm({ ...credForm, adminUsername: e.target.value })}
                autoComplete="off"
                className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-emerald-500"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Mật khẩu Admin mới</span>
              <input
                type="password"
                value={credForm.adminPassword}
                onChange={(e) => setCredForm({ ...credForm, adminPassword: e.target.value })}
                autoComplete="new-password"
                placeholder="Để trống nếu giữ nguyên"
                className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white placeholder:text-slate-600 focus:outline-none focus:border-emerald-500"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Mật khẩu xem CLB mới</span>
              <input
                type="password"
                value={credForm.viewPassword}
                onChange={(e) => setCredForm({ ...credForm, viewPassword: e.target.value })}
                autoComplete="new-password"
                placeholder="Để trống nếu giữ nguyên"
                className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white placeholder:text-slate-600 focus:outline-none focus:border-emerald-500"
              />
            </label>

            {credError && (
              <div className="flex items-start gap-2 px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{credError}</span>
              </div>
            )}

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setCredClub(null)}
                className="flex-1 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold transition cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={credSaving}
                className="flex-1 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 text-xs font-black flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                {credSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                Lưu thay đổi
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete club modal */}
      {deleteClubTarget && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-slate-900 border border-rose-500/40 rounded-2xl p-5 space-y-3 shadow-2xl">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-rose-400" />
              <h3 className="text-sm font-extrabold text-white">Xóa vĩnh viễn CLB</h3>
            </div>
            <p className="text-xs text-slate-300">
              Thao tác này sẽ xóa <strong className="text-rose-300">{deleteClubTarget.name}</strong> cùng toàn bộ thành viên,
              trận đấu, giải đấu và giao dịch quỹ. Không thể hoàn tác.
            </p>
            <p className="text-[11px] text-slate-400">
              Nhập <span className="font-mono text-rose-300">{deleteClubTarget.slug}</span> để xác nhận:
            </p>
            <input
              value={deleteConfirmText}
              onChange={(e) => setDeleteConfirmText(e.target.value)}
              placeholder={deleteClubTarget.slug}
              autoComplete="off"
              className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white placeholder:text-slate-600 focus:outline-none focus:border-rose-500"
            />

            {deleteError && (
              <div className="flex items-start gap-2 px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{deleteError}</span>
              </div>
            )}

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setDeleteClubTarget(null)}
                className="flex-1 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold transition cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleDeleteClub}
                disabled={deleting || deleteConfirmText.trim().toLowerCase() !== deleteClubTarget.slug.toLowerCase()}
                className="flex-1 py-2 rounded-xl bg-rose-500 hover:bg-rose-400 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-black flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                {deleting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                Xóa vĩnh viễn
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Change own password modal */}
      {showPasswordModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleChangePassword}
            autoComplete="off"
            className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3 shadow-2xl"
          >
            <div className="flex items-center gap-2">
              <KeyRound className="w-5 h-5 text-amber-400" />
              <h3 className="text-sm font-extrabold text-white">Đổi mật khẩu Super Admin</h3>
            </div>

            {[
              { key: 'current', label: 'Mật khẩu hiện tại', ac: 'off' },
              { key: 'next', label: 'Mật khẩu mới (≥ 8 ký tự)', ac: 'new-password' },
              { key: 'confirm', label: 'Nhập lại mật khẩu mới', ac: 'new-password' },
            ].map((field) => (
              <label key={field.key} className="space-y-1 block">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{field.label}</span>
                <input
                  type="password"
                  autoComplete={field.ac}
                  value={pwForm[field.key as keyof typeof pwForm]}
                  onChange={(e) => setPwForm({ ...pwForm, [field.key]: e.target.value })}
                  className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-emerald-500"
                />
              </label>
            ))}

            {pwError && (
              <div className="flex items-start gap-2 px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{pwError}</span>
              </div>
            )}

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowPasswordModal(false)}
                className="flex-1 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold transition cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={pwSaving || !pwForm.current || !pwForm.next}
                className="flex-1 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 text-xs font-black flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                {pwSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                Đổi mật khẩu
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Toast */}
      {notice && (
        <div
          className={`fixed bottom-4 right-4 z-[60] max-w-sm px-4 py-3 rounded-xl border text-xs font-semibold shadow-2xl flex items-start gap-2 ${
            notice.type === 'success'
              ? 'bg-emerald-950 border-emerald-500/40 text-emerald-200'
              : 'bg-rose-950 border-rose-500/40 text-rose-200'
          }`}
        >
          {notice.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <span>{notice.message}</span>
        </div>
      )}
    </div>
  );
};
