import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext.tsx';
import { useClub } from '../context/ClubContext.tsx';
import { api } from '../services/api.ts';
import { BrandLogo } from './BrandLogo.tsx';
import { ClubCreateFields } from './ClubCreateFields.tsx';
import { AuditLogRow, SuperClubRow, SuperOverview, SuperTournamentRow } from '../types/index.ts';
import {
  AlertTriangle,
  Building2,
  CalendarDays,
  CheckCircle2,
  CircleDollarSign,
  Eye,
  EyeOff,
  Globe,
  History,
  Home,
  KeyRound,
  Loader2,
  LogIn,
  LogOut,
  MapPin,
  Pencil,
  PlusCircle,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Trophy,
  Upload,
  Users,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import {
  CLUB_REGION_SUGGESTIONS,
  CLUB_SPORT_OPTIONS,
  ClubCreateFormValues,
  buildClubCreatePayload,
  emptyClubCreateForm,
  toClubSlug,
  validateClubCreateForm,
} from '../lib/club-form.ts';
import { compressClubLogo } from '../utils/imageUpload.ts';
import { AUDIT_ACTION_LABELS, getAuditActionLabel } from '../lib/audit-labels.ts';

const TOURNAMENT_STATUS_LABELS: Record<string, string> = {
  scheduled: 'Sắp diễn ra',
  draft: 'Nháp',
  ongoing: 'Đang diễn ra',
  completed: 'Đã kết thúc',
};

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

const AUDIT_FILTER_ACTIONS = Object.keys(AUDIT_ACTION_LABELS);

interface SuperClubEditForm {
  name: string;
  slug: string;
  sport: string;
  region: string;
  location: string;
  phone: string;
  description: string;
  logoUrl: string | null;
  defaultLossFeePerPlayer: number;
  isPublic: boolean;
  dataClass: string;
}

export const SuperAdminView: React.FC = () => {
  const { superSession, setSuperSession, clearSuperSession, setClubAdminSession } = useAuth();
  const { activeClub, setActiveClub, goHome, refreshClubs } = useClub();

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

  const [activeTab, setActiveTab] = useState<'overview' | 'tournaments'>('overview');

  const [editClub, setEditClub] = useState<SuperClubRow | null>(null);
  const [editForm, setEditForm] = useState<SuperClubEditForm>({
    name: '',
    slug: '',
    sport: 'Cầu lông',
    region: '',
    location: '',
    phone: '',
    description: '',
    logoUrl: null,
    defaultLossFeePerPlayer: 20000,
    isPublic: false,
    dataClass: 'real',
  });
  const [editLogoUploading, setEditLogoUploading] = useState(false);
  const [editLogoError, setEditLogoError] = useState<string | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [editSaving, setEditSaving] = useState(false);

  const [tournaments, setTournaments] = useState<SuperTournamentRow[]>([]);
  const [tournamentsLoading, setTournamentsLoading] = useState(false);
  const [tournamentsError, setTournamentsError] = useState<string | null>(null);
  const [tournamentSearch, setTournamentSearch] = useState('');
  const [tournamentStatusFilter, setTournamentStatusFilter] = useState('all');
  const [tournamentClubFilter, setTournamentClubFilter] = useState('all');
  const [deleteTournamentTarget, setDeleteTournamentTarget] = useState<SuperTournamentRow | null>(null);
  const [deletingTournament, setDeletingTournament] = useState(false);
  const [deleteTournamentError, setDeleteTournamentError] = useState<string | null>(null);

  const [auditFilters, setAuditFilters] = useState({ clubId: 'all', action: 'all', q: '' });
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);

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

  const loadAuditLogs = useCallback(async () => {
    if (!token) return;
    setAuditLoading(true);
    setAuditError(null);
    try {
      const logs = await api.superAuditLogs(token, {
        limit: 200,
        clubId: auditFilters.clubId === 'all' ? undefined : Number(auditFilters.clubId),
        action: auditFilters.action === 'all' ? undefined : auditFilters.action,
        q: auditFilters.q.trim() || undefined,
      });
      setAuditLogs(logs);
    } catch (err: any) {
      setAuditError(err?.message || 'Không thể tải nhật ký hoạt động');
    } finally {
      setAuditLoading(false);
    }
  }, [token, auditFilters]);

  useEffect(() => {
    if (!token) return;
    const timer = window.setTimeout(() => {
      void loadAuditLogs();
    }, 300);
    return () => window.clearTimeout(timer);
  }, [token, loadAuditLogs]);

  const loadTournaments = useCallback(async () => {
    if (!token) return;
    setTournamentsLoading(true);
    setTournamentsError(null);
    try {
      const rows = await api.superListTournaments(token);
      setTournaments(rows);
    } catch (err: any) {
      setTournamentsError(err?.message || 'Không thể tải danh sách giải đấu');
    } finally {
      setTournamentsLoading(false);
    }
  }, [token]);

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setLoadError(null);
    try {
      const data = await api.superOverview(token);
      setOverview(data);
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
  }, [token, clearSuperSession]);

  useEffect(() => {
    if (token) {
      void load();
      void loadTournaments();
    }
  }, [token, load, loadTournaments]);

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
    setAuditError(null);
    setTournaments([]);
    setTournamentsError(null);
    setEditClub(null);
    setDeleteTournamentTarget(null);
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
      await Promise.all([load(), refreshClubs(), loadTournaments()]);
      void loadAuditLogs();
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
      void loadAuditLogs();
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
      await Promise.all([load(), refreshClubs(), loadTournaments()]);
      void loadAuditLogs();
    } catch (err: any) {
      setDeleteError(err?.message || 'Không thể xóa CLB');
    } finally {
      setDeleting(false);
    }
  };

  const openEditClub = (club: SuperClubRow) => {
    setEditClub(club);
    setEditForm({
      name: club.name || '',
      slug: club.slug || '',
      sport: club.sport || 'Cầu lông',
      region: club.region || '',
      location: club.location || '',
      phone: club.phone || '',
      description: club.description || '',
      logoUrl: club.logoUrl || null,
      defaultLossFeePerPlayer: club.defaultLossFeePerPlayer || 0,
      isPublic: Boolean(club.isPublic),
      dataClass: club.dataClass || 'real',
    });
    setEditLogoError(null);
    setEditError(null);
  };

  const handleEditLogoFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    setEditLogoError(null);
    setEditLogoUploading(true);
    try {
      const dataUrl = await compressClubLogo(file);
      setEditForm((form) => ({ ...form, logoUrl: dataUrl }));
    } catch (err: any) {
      setEditLogoError(err?.message || 'Không thể xử lý ảnh logo. Vui lòng chọn ảnh khác.');
    } finally {
      setEditLogoUploading(false);
    }
  };

  const handleSaveEditClub = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !editClub || editSaving) return;
    setEditError(null);
    if (!editForm.name.trim()) {
      setEditError('Tên CLB không được để trống.');
      return;
    }
    if (editLogoError) {
      setEditError('Logo CLB đang lỗi, vui lòng chọn ảnh khác hoặc xóa logo trước khi lưu.');
      return;
    }
    if (!Number.isFinite(editForm.defaultLossFeePerPlayer) || editForm.defaultLossFeePerPlayer < 0) {
      setEditError('Mức phạt thua trận phải là số không âm.');
      return;
    }
    setEditSaving(true);
    try {
      const updated = await api.superUpdateClub(token, editClub.id, {
        name: editForm.name.trim(),
        slug: toClubSlug(editForm.slug.trim() || editForm.name) || editClub.slug,
        sport: editForm.sport.trim() || 'Cầu lông',
        region: editForm.region.trim(),
        location: editForm.location.trim(),
        phone: editForm.phone.trim(),
        description: editForm.description.trim(),
        logoUrl: editForm.logoUrl || null,
        defaultLossFeePerPlayer: editForm.defaultLossFeePerPlayer,
        isPublic: editForm.isPublic,
        dataClass: editForm.dataClass,
      });
      if (activeClub && activeClub.id === updated.id) {
        setActiveClub(updated, false);
      }
      flash('success', `Đã cập nhật thông tin CLB ${updated.name}`);
      setEditClub(null);
      await Promise.all([load(), refreshClubs()]);
      void loadAuditLogs();
    } catch (err: any) {
      setEditError(err?.message || 'Không thể cập nhật CLB');
    } finally {
      setEditSaving(false);
    }
  };

  const handleDeleteTournament = async () => {
    if (!token || !deleteTournamentTarget || deletingTournament) return;
    setDeleteTournamentError(null);
    setDeletingTournament(true);
    try {
      await api.superDeleteTournament(token, deleteTournamentTarget.id);
      flash('success', `Đã xóa giải "${deleteTournamentTarget.name}" của CLB ${deleteTournamentTarget.clubName}`);
      setDeleteTournamentTarget(null);
      await Promise.all([load(), refreshClubs(), loadTournaments()]);
      void loadAuditLogs();
    } catch (err: any) {
      setDeleteTournamentError(err?.message || 'Không thể xóa giải đấu');
    } finally {
      setDeletingTournament(false);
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

  const filteredTournaments = tournaments.filter((tournament) => {
    if (tournamentStatusFilter !== 'all' && tournament.status !== tournamentStatusFilter) {
      return false;
    }
    if (tournamentClubFilter !== 'all' && String(tournament.clubId) !== tournamentClubFilter) {
      return false;
    }
    const q = tournamentSearch.trim().toLowerCase();
    if (q) {
      const hay = `${tournament.name} ${tournament.clubName} ${tournament.clubSlug}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const editSportOptions =
    editForm.sport && !CLUB_SPORT_OPTIONS.includes(editForm.sport)
      ? [editForm.sport, ...CLUB_SPORT_OPTIONS]
      : CLUB_SPORT_OPTIONS;
  const editSlugPreview = toClubSlug(editForm.slug.trim() || editForm.name) || editClub?.slug || '';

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

        {/* Tabs */}
        <div className="flex items-center gap-1 bg-slate-900 p-1 rounded-xl border border-slate-800 w-fit">
          <button
            type="button"
            onClick={() => setActiveTab('overview')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
              activeTab === 'overview' ? 'bg-emerald-500 text-slate-950' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Building2 className="w-3.5 h-3.5" />
            Tổng quan
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('tournaments')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
              activeTab === 'tournaments' ? 'bg-emerald-500 text-slate-950' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Trophy className="w-3.5 h-3.5" />
            Giải đấu ({tournaments.length})
          </button>
        </div>

        {loadError && (
          <div className="flex items-start gap-2 px-3 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{loadError}</span>
          </div>
        )}

        {activeTab === 'overview' && (
        <>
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
                    <div className="min-w-0 flex items-center gap-2.5">
                      {club.logoUrl ? (
                        <img
                          src={club.logoUrl}
                          alt={`Logo ${club.name}`}
                          className="w-10 h-10 rounded-xl object-cover border border-slate-700 shrink-0"
                        />
                      ) : (
                        <div className="w-10 h-10 rounded-xl bg-slate-950 border border-slate-800 text-slate-500 flex items-center justify-center shrink-0">
                          <Building2 className="w-5 h-5" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="text-sm font-extrabold text-white truncate">{club.name}</h3>
                          <span className="text-[11px] font-mono text-emerald-400">/{club.slug}</span>
                          {club.dataClass === 'demo' && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[9px] font-bold uppercase">
                              demo
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5 truncate">
                          Admin: <span className="text-slate-200 font-semibold">{club.adminUsername || '—'}</span>
                          {club.sport ? ` · ${club.sport}` : ''}
                          {club.region ? ` · ${club.region}` : ''}
                          {club.location ? ` · ${club.location}` : ''}
                          {club.phone ? ` · SĐT ${club.phone}` : ''}
                        </div>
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
                      onClick={() => openEditClub(club)}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[11px] font-bold flex items-center gap-1 transition cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5 text-sky-400" />
                      Sửa CLB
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
              <div className="flex items-center justify-between gap-2 mb-2">
                <h2 className="text-xs font-extrabold text-white flex items-center gap-2">
                  <History className="w-4 h-4 text-sky-400" />
                  Nhật Ký Hoạt Động ({auditLogs.length})
                </h2>
                <button
                  type="button"
                  onClick={() => void loadAuditLogs()}
                  disabled={auditLoading}
                  className="p-1.5 rounded-lg bg-slate-950 border border-slate-700 text-slate-300 hover:text-white transition cursor-pointer disabled:opacity-50"
                  title="Làm mới nhật ký"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${auditLoading ? 'animate-spin' : ''}`} />
                </button>
              </div>

              <div className="space-y-1.5 mb-2">
                <div className="relative">
                  <Search className="w-3 h-3 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    value={auditFilters.q}
                    onChange={(e) => setAuditFilters((f) => ({ ...f, q: e.target.value }))}
                    placeholder="Tìm người thao tác hoặc chi tiết..."
                    className="w-full pl-7 pr-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-[11px] text-white placeholder:text-slate-600 focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <select
                    value={auditFilters.clubId}
                    onChange={(e) => setAuditFilters((f) => ({ ...f, clubId: e.target.value }))}
                    className="px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-[11px] text-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="all">Tất cả CLB</option>
                    {clubs.map((club) => (
                      <option key={club.id} value={String(club.id)}>
                        {club.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={auditFilters.action}
                    onChange={(e) => setAuditFilters((f) => ({ ...f, action: e.target.value }))}
                    className="px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-[11px] text-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="all">Tất cả thao tác</option>
                    {AUDIT_FILTER_ACTIONS.map((action) => (
                      <option key={action} value={action}>
                        {getAuditActionLabel(action)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {auditError && (
                <div className="mb-2 flex items-start gap-2 px-2.5 py-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-[11px]">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{auditError}</span>
                </div>
              )}

              <div className="space-y-1.5 max-h-80 overflow-y-auto pr-1">
                {auditLogs.map((log) => {
                  const clubName = log.clubId ? clubs.find((club) => club.id === log.clubId)?.name : null;
                  return (
                    <div key={log.id} className="rounded-xl bg-slate-950/60 border border-slate-800/80 px-2.5 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-slate-200 truncate">
                          {getAuditActionLabel(log.action)}
                        </span>
                        <span className="text-[10px] text-slate-500 shrink-0">{formatDateTime(log.createdAt)}</span>
                      </div>
                      <div className="text-[10px] text-slate-400 mt-0.5 truncate">
                        {log.actor} ({log.role})
                        {log.clubId ? ` · ${clubName || `CLB #${log.clubId}`}` : ''}
                        {log.details ? ` · ${log.details}` : ''}
                      </div>
                    </div>
                  );
                })}
                {!auditLogs.length && !auditLoading && (
                  <p className="text-[11px] text-slate-500">
                    {auditFilters.clubId !== 'all' || auditFilters.action !== 'all' || auditFilters.q.trim()
                      ? 'Không có nhật ký phù hợp bộ lọc.'
                      : 'Chưa có nhật ký hoạt động.'}
                  </p>
                )}
              </div>
            </div>
          </section>
        </div>
        </>
        )}

        {activeTab === 'tournaments' && (
          <section className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
                  <Trophy className="w-4 h-4 text-fuchsia-400" />
                  Giải Đấu Toàn Hệ Thống ({filteredTournaments.length}/{tournaments.length})
                </h2>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Xem toàn bộ giải đấu của mọi câu lạc bộ và xóa vĩnh viễn khi cần (kèm dữ liệu trận, đội, sân, trọng tài).
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadTournaments()}
                disabled={tournamentsLoading}
                className="px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-bold flex items-center gap-1.5 transition disabled:opacity-50 cursor-pointer self-start sm:self-auto"
              >
                <RefreshCw className={`w-4 h-4 ${tournamentsLoading ? 'animate-spin' : ''}`} />
                Làm mới
              </button>
            </div>

            <div className="flex flex-col sm:flex-row gap-2 bg-slate-900 border border-slate-800 rounded-2xl p-3">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={tournamentSearch}
                  onChange={(e) => setTournamentSearch(e.target.value)}
                  placeholder="Tìm theo tên giải, tên CLB hoặc slug..."
                  className="w-full pl-8 pr-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white placeholder:text-slate-600 focus:outline-none focus:border-emerald-500"
                />
              </div>
              <select
                value={tournamentStatusFilter}
                onChange={(e) => setTournamentStatusFilter(e.target.value)}
                className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-emerald-500"
              >
                <option value="all">Tất cả trạng thái</option>
                <option value="scheduled">Sắp diễn ra</option>
                <option value="ongoing">Đang diễn ra</option>
                <option value="completed">Đã kết thúc</option>
                <option value="draft">Nháp</option>
              </select>
              <select
                value={tournamentClubFilter}
                onChange={(e) => setTournamentClubFilter(e.target.value)}
                className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-emerald-500"
              >
                <option value="all">Tất cả CLB</option>
                {clubs.map((club) => (
                  <option key={club.id} value={String(club.id)}>
                    {club.name}
                  </option>
                ))}
              </select>
            </div>

            {tournamentsError && (
              <div className="flex items-start gap-2 px-3 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{tournamentsError}</span>
              </div>
            )}

            {tournamentsLoading && tournaments.length === 0 && (
              <div className="rounded-2xl border border-slate-800 bg-slate-900 p-8 flex items-center justify-center gap-2 text-xs text-slate-400">
                <Loader2 className="w-4 h-4 animate-spin" />
                Đang tải danh sách giải đấu...
              </div>
            )}

            {!tournamentsLoading && filteredTournaments.length === 0 && (
              <div className="rounded-2xl border border-dashed border-slate-800 p-8 text-center text-xs text-slate-500">
                {tournaments.length === 0 ? 'Chưa có giải đấu nào trên hệ thống.' : 'Không có giải đấu phù hợp bộ lọc.'}
              </div>
            )}

            <div className="space-y-2.5">
              {filteredTournaments.map((tournament) => {
                const statusLabel = TOURNAMENT_STATUS_LABELS[tournament.status] || tournament.status;
                const statusClass =
                  tournament.status === 'ongoing'
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                    : tournament.status === 'completed'
                      ? 'bg-slate-700/40 text-slate-300 border-slate-600'
                      : tournament.status === 'scheduled'
                        ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                        : 'bg-slate-800 text-slate-400 border-slate-700';
                return (
                  <div key={tournament.id} className="rounded-2xl bg-slate-900 border border-slate-800 p-3.5 space-y-2.5">
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="text-sm font-extrabold text-white truncate">{tournament.name}</h3>
                          <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold uppercase ${statusClass}`}>
                            {statusLabel}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="text-emerald-400 font-semibold">{tournament.clubName}</span>
                          <span className="font-mono text-slate-500">/{tournament.clubSlug}</span>
                          {tournament.startDate && (
                            <span className="inline-flex items-center gap-1">
                              <CalendarDays className="w-3 h-3" />
                              {tournament.startDate}
                              {tournament.endDate && tournament.endDate !== tournament.startDate ? ` → ${tournament.endDate}` : ''}
                            </span>
                          )}
                          {tournament.sport && <span>· {tournament.sport}</span>}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteTournamentTarget(tournament);
                          setDeleteTournamentError(null);
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-300 text-[11px] font-bold flex items-center gap-1 transition cursor-pointer self-start sm:self-auto shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Xóa giải
                      </button>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                      {[
                        { label: 'Hạng mục', value: tournament.categoryCount },
                        { label: 'Đội', value: tournament.teamCount },
                        { label: 'Trận đã xong', value: `${tournament.completedMatchCount}/${tournament.matchCount}` },
                        { label: 'Tạo lúc', value: formatDateTime(tournament.createdAt) },
                      ].map((stat) => (
                        <div key={stat.label} className="rounded-xl bg-slate-950/60 border border-slate-800/80 py-1.5 px-2">
                          <div className="text-[10px] uppercase tracking-wider text-slate-500">{stat.label}</div>
                          <div className="text-[11px] font-bold text-slate-200 truncate">{stat.value}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}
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

      {/* Edit club modal */}
      {editClub && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveEditClub}
            noValidate
            autoComplete="off"
            className="w-full max-w-lg max-h-[92vh] overflow-y-auto bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3.5 shadow-2xl my-auto"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Pencil className="w-5 h-5 text-sky-400 shrink-0" />
                <h3 className="text-sm font-extrabold text-white truncate">Sửa CLB: {editClub.name}</h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!editSaving) setEditClub(null);
                }}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
                aria-label="Đóng"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {editError && (
              <div className="flex items-start gap-2 px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{editError}</span>
              </div>
            )}

            <fieldset disabled={editSaving} className="space-y-3">
              <div className="flex items-center gap-3 p-3 rounded-xl bg-slate-950 border border-slate-800">
                <div className="w-16 h-16 rounded-xl bg-slate-900 border border-slate-700 overflow-hidden flex items-center justify-center shrink-0">
                  {editForm.logoUrl ? (
                    <img src={editForm.logoUrl} alt="Logo CLB" className="w-full h-full object-cover" />
                  ) : (
                    <Building2 className="w-6 h-6 text-slate-500" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold text-white">Logo CLB</div>
                  <p className="text-[10px] text-slate-400 mt-0.5">JPG/PNG/WebP tối đa 5 MB, tự cắt vuông và nén.</p>
                  <div className="flex flex-wrap items-center gap-2 mt-2">
                    <label className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                      editLogoUploading ? 'bg-slate-800 text-slate-400 cursor-wait' : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                    }`}>
                      {editLogoUploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                      {editLogoUploading ? 'Đang xử lý...' : editForm.logoUrl ? 'Đổi logo' : 'Tải logo lên'}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="hidden"
                        disabled={editLogoUploading}
                        onChange={handleEditLogoFile}
                      />
                    </label>
                    {editForm.logoUrl && !editLogoUploading && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditForm((form) => ({ ...form, logoUrl: null }));
                          setEditLogoError(null);
                        }}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 text-[11px] font-bold transition cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Xóa logo
                      </button>
                    )}
                  </div>
                  {editLogoError && (
                    <div className="mt-1.5 text-[11px] text-rose-300 flex items-center gap-1">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>{editLogoError}</span>
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1 block">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Tên CLB</span>
                  <input
                    value={editForm.name}
                    onChange={(e) => {
                      setEditForm({ ...editForm, name: e.target.value });
                      if (editError) setEditError(null);
                    }}
                    className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-emerald-500"
                  />
                </label>
                <label className="space-y-1 block">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Slug</span>
                  <div className="relative">
                    <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500 text-xs">/</span>
                    <input
                      value={editForm.slug}
                      onChange={(e) => {
                        setEditForm({ ...editForm, slug: e.target.value });
                        if (editError) setEditError(null);
                      }}
                      className="w-full pl-5 pr-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white font-mono focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <span className="text-[10px] text-slate-500 block">
                    Link công khai: <span className="font-mono text-emerald-400">/{editSlugPreview || 'ten-clb'}</span>
                    {editSlugPreview && editClub && editSlugPreview !== editClub.slug && (
                      <span className="text-amber-400"> · sẽ đổi đường dẫn cũ</span>
                    )}
                  </span>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1 block">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Môn thể thao</span>
                  <select
                    value={editForm.sport}
                    onChange={(e) => setEditForm({ ...editForm, sport: e.target.value })}
                    className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-emerald-500"
                  >
                    {editSportOptions.map((option) => (
                      <option key={option} value={option}>{option}</option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1 block">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                    <MapPin className="w-3 h-3" />
                    Khu vực / Tỉnh thành
                  </span>
                  <input
                    list="super-edit-region-suggestions"
                    value={editForm.region}
                    onChange={(e) => setEditForm({ ...editForm, region: e.target.value })}
                    placeholder="VD: TP. Hồ Chí Minh"
                    className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white placeholder:text-slate-600 focus:outline-none focus:border-emerald-500"
                  />
                  <datalist id="super-edit-region-suggestions">
                    {CLUB_REGION_SUGGESTIONS.map((item) => (
                      <option key={item} value={item} />
                    ))}
                  </datalist>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1 block">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Số điện thoại</span>
                  <input
                    value={editForm.phone}
                    onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
                    className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-emerald-500"
                  />
                </label>
                <label className="space-y-1 block">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Địa điểm sân tập</span>
                  <input
                    value={editForm.location}
                    onChange={(e) => setEditForm({ ...editForm, location: e.target.value })}
                    className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-emerald-500"
                  />
                </label>
              </div>

              <label className="space-y-1 block">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Giới thiệu CLB</span>
                <textarea
                  rows={2}
                  value={editForm.description}
                  onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
                  className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-emerald-500"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1 block">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Phạt thua mặc định (VNĐ / người)</span>
                  <input
                    type="number"
                    min={0}
                    step={5000}
                    value={editForm.defaultLossFeePerPlayer}
                    onChange={(e) => setEditForm({ ...editForm, defaultLossFeePerPlayer: Number(e.target.value) })}
                    className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white font-mono focus:outline-none focus:border-emerald-500"
                  />
                </label>
                <label className="space-y-1 block">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Phân loại dữ liệu</span>
                  <select
                    value={editForm.dataClass}
                    onChange={(e) => setEditForm({ ...editForm, dataClass: e.target.value })}
                    className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="real">Dữ liệu thật (real)</option>
                    <option value="demo">Dữ liệu demo (demo)</option>
                  </select>
                </label>
              </div>

              <label className="flex items-start gap-2.5 p-2.5 rounded-xl bg-slate-950 border border-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editForm.isPublic}
                  onChange={(e) => setEditForm({ ...editForm, isPublic: e.target.checked })}
                  className="mt-0.5 w-4 h-4 accent-emerald-500 cursor-pointer"
                />
                <span>
                  <span className="text-xs font-bold text-white flex items-center gap-1.5">
                    <Globe className="w-3.5 h-3.5 text-emerald-400" />
                    Công khai trang giải đấu
                  </span>
                  <span className="block text-[10px] text-slate-400 mt-0.5">
                    Khán giả xem trang CLB và giải đấu mà không cần mật khẩu CLB.
                  </span>
                </span>
              </label>
            </fieldset>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditClub(null)}
                disabled={editSaving}
                className="flex-1 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold transition cursor-pointer disabled:opacity-50"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={editSaving}
                className="flex-1 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 text-xs font-black flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                {editSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                Lưu thay đổi
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete tournament modal */}
      {deleteTournamentTarget && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-slate-900 border border-rose-500/40 rounded-2xl p-5 space-y-3 shadow-2xl">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-rose-400" />
              <h3 className="text-sm font-extrabold text-white">Xóa vĩnh viễn giải đấu</h3>
            </div>
            <p className="text-xs text-slate-300">
              Thao tác này sẽ xóa giải <strong className="text-rose-300">{deleteTournamentTarget.name}</strong> của CLB{' '}
              <strong className="text-rose-300">{deleteTournamentTarget.clubName}</strong> cùng{' '}
              {deleteTournamentTarget.categoryCount} hạng mục, {deleteTournamentTarget.teamCount} đội,{' '}
              {deleteTournamentTarget.matchCount} trận, sân và phân công trọng tài. Không thể hoàn tác.
            </p>
            <p className="text-[11px] text-slate-400">
              Các trận đấu ngoài giải (nếu có) vẫn được giữ lại và chỉ bỏ liên kết với giải.
            </p>

            {deleteTournamentError && (
              <div className="flex items-start gap-2 px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{deleteTournamentError}</span>
              </div>
            )}

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setDeleteTournamentTarget(null)}
                disabled={deletingTournament}
                className="flex-1 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold transition cursor-pointer disabled:opacity-50"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleDeleteTournament}
                disabled={deletingTournament}
                className="flex-1 py-2 rounded-xl bg-rose-500 hover:bg-rose-400 disabled:opacity-50 text-white text-xs font-black flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                {deletingTournament ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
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
