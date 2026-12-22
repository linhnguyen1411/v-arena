import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, ArrowLeft, ChevronRight, LogIn, LogOut, RefreshCw, ShieldCheck, Trophy } from 'lucide-react';
import { api } from '../services/api.ts';
import type { PublicConfig, RefereeMeOut } from '../types/index.ts';
import { GoogleSignInButton } from './GoogleSignInButton.tsx';
import {
  clearRefereeSession,
  getRefereeLastClubPath,
  getRefereeSession,
  navigateApp,
  setRefereeSession,
} from '../utils/refereeSession.ts';

const STATUS_LABELS: Record<string, string> = {
  scheduled: 'Sắp diễn ra',
  ongoing: 'Đang diễn ra',
  completed: 'Đã kết thúc',
  draft: 'Bản nháp',
};

const STATUS_STYLES: Record<string, string> = {
  scheduled: 'border-sky-500/40 bg-sky-500/10 text-sky-200',
  ongoing: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200',
  completed: 'border-slate-600 bg-slate-800 text-slate-300',
  draft: 'border-slate-700 bg-slate-900 text-slate-400',
};

export const RefereePortal: React.FC = () => {
  const [session, setSession] = useState<string>(() => getRefereeSession());
  const nextPath = (() => {
    try {
      const raw = new URLSearchParams(window.location.search).get('next') || '';
      return /^\/referee\/tournament\/\d+$/.test(raw) ? raw : null;
    } catch {
      return null;
    }
  })();
  const [me, setMe] = useState<RefereeMeOut | null>(null);
  const [loading, setLoading] = useState(Boolean(session));
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    api
      .getPublicConfig()
      .then((cfg) => setConfig(cfg))
      .catch(() => setConfig(null));
  }, []);

  const loadMe = useCallback(async (sessionToken: string, cancelledRef?: { cancelled: boolean }) => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await api.refereeMe(sessionToken);
      if (cancelledRef?.cancelled) return;
      setMe(data);
    } catch (err: any) {
      if (cancelledRef?.cancelled) return;
      const status = err?.status;
      if (status === 401) {
        clearRefereeSession();
        setSession('');
        setMe(null);
        setNotice('Phiên đăng nhập trọng tài đã hết hạn. Vui lòng đăng nhập lại.');
      } else {
        setLoadError(err?.message || 'Không thể tải thông tin tài khoản trọng tài.');
      }
    } finally {
      if (!cancelledRef?.cancelled) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!session) {
      setMe(null);
      setLoading(false);
      return;
    }
    const ref = { cancelled: false };
    void loadMe(session, ref);
    return () => {
      ref.cancelled = true;
    };
  }, [session, reloadKey, loadMe]);

  const handleLoginSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setActionError(null);
    if (!phone.trim()) {
      setActionError('Vui lòng nhập số điện thoại.');
      return;
    }
    if (!password) {
      setActionError('Vui lòng nhập mật khẩu.');
      return;
    }
    setBusy(true);
    try {
      const res = await api.refereeLogin({ phone: phone.trim(), password });
      setRefereeSession(res.token);
      setNotice(null);
      setPassword('');
      setSession(res.token);
      if (nextPath) navigateApp(nextPath);
    } catch (err: any) {
      setActionError(err?.message || 'Không thể đăng nhập trọng tài.');
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleCredential = async (credential: string) => {
    if (busy) return;
    setActionError(null);
    setBusy(true);
    try {
      const res = await api.refereeGoogle({ credential });
      setRefereeSession(res.token);
      setNotice(null);
      setSession(res.token);
      if (nextPath) navigateApp(nextPath);
    } catch (err: any) {
      setActionError(err?.message || 'Không thể đăng nhập bằng Google.');
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = () => {
    clearRefereeSession();
    setSession('');
    setMe(null);
    setLoadError(null);
    setNotice(null);
    setActionError(null);
  };

  const googleReady = Boolean(config?.googleEnabled && config?.googleClientId);

  if (!session) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-5 sm:p-6 space-y-5 shadow-2xl">
          <div className="space-y-1 text-center">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <h1 className="font-display text-2xl font-extrabold uppercase text-white pt-2">
              Cổng Trọng Tài
            </h1>
            <p className="text-xs text-slate-400">
              Đăng nhập để xem các giải đấu bạn được phân công làm trọng tài.
            </p>
          </div>

          {notice && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-xs font-semibold text-amber-200">
              {notice}
            </div>
          )}

          <form onSubmit={handleLoginSubmit} className="space-y-3">
            <label className="block space-y-1">
              <span className="text-xs font-bold text-slate-300">Số điện thoại</span>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="VD: 0912345678"
                autoComplete="tel"
                disabled={busy}
                className="w-full h-11 rounded-xl border border-slate-700 bg-slate-950/70 px-3 text-sm text-white placeholder:text-slate-600 focus:outline-none focus:border-emerald-500 disabled:opacity-50"
                data-testid="referee-portal-phone"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-bold text-slate-300">Mật khẩu</span>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Mật khẩu của bạn"
                autoComplete="current-password"
                disabled={busy}
                className="w-full h-11 rounded-xl border border-slate-700 bg-slate-950/70 px-3 text-sm text-white placeholder:text-slate-600 focus:outline-none focus:border-emerald-500 disabled:opacity-50"
                data-testid="referee-portal-password"
              />
            </label>

            {actionError && (
              <div
                className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2.5 text-xs font-semibold text-rose-200 flex items-start gap-2"
                data-testid="referee-portal-error"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{actionError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full h-12 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm font-black inline-flex items-center justify-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer"
              data-testid="referee-portal-submit"
            >
              <LogIn className="w-4 h-4" />
              {busy ? 'Đang đăng nhập…' : 'Đăng Nhập'}
            </button>
          </form>

          <div className="space-y-2">
            <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-slate-500">
              <span className="h-px flex-1 bg-slate-800" />
              Hoặc
              <span className="h-px flex-1 bg-slate-800" />
            </div>
            {googleReady ? (
              <GoogleSignInButton
                clientId={config?.googleClientId || ''}
                onCredential={(credential) => void handleGoogleCredential(credential)}
                onError={(message) => setActionError(message)}
              />
            ) : (
              <div
                className="rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2.5 text-xs text-slate-400"
                data-testid="referee-google-unconfigured"
              >
                Đăng nhập Google chưa được cấu hình trên hệ thống. Vui lòng đăng nhập bằng số điện
                thoại và mật khẩu.
              </div>
            )}
          </div>

          <p className="text-xs text-slate-400 text-center">
            Trọng tài mới vui lòng mở link mời của giải đấu để đăng ký tài khoản.
          </p>

          <button
            type="button"
            onClick={() => navigateApp('/')}
            className="w-full text-xs font-semibold text-slate-400 hover:text-white cursor-pointer"
          >
            Về trang chủ
          </button>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
        <div className="flex flex-col items-center gap-3">
          <div className="w-10 h-10 rounded-full border-4 border-emerald-500/20 border-t-emerald-500 animate-spin" />
          <p className="text-sm text-slate-400">Đang tải cổng trọng tài…</p>
        </div>
      </div>
    );
  }

  if (loadError || !me) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-2xl border border-rose-500/30 bg-slate-900 p-6 text-center space-y-4">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-rose-500/15 border border-rose-500/30 text-rose-400 flex items-center justify-center">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <h1 className="font-display text-xl font-extrabold uppercase text-white">
            Không Thể Mở Cổng Trọng Tài
          </h1>
          <p className="text-sm text-rose-300" data-testid="referee-portal-load-error">
            {loadError || 'Không có dữ liệu tài khoản trọng tài.'}
          </p>
          <div className="flex flex-col sm:flex-row gap-2">
            <button
              type="button"
              onClick={() => setReloadKey((key) => key + 1)}
              className="flex-1 py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 text-sm font-bold cursor-pointer"
            >
              Thử lại
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="flex-1 py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm font-black cursor-pointer"
            >
              Đăng xuất
            </button>
          </div>
        </div>
      </div>
    );
  }

  const lastClubPath = getRefereeLastClubPath();
  const fallbackTournament = me.tournaments[0];
  const backToTournamentPath =
    me.tournaments.length > 0
      ? lastClubPath ||
        (fallbackTournament?.clubSlug
          ? `/${fallbackTournament.clubSlug}?tab=tournaments&tournament=${fallbackTournament.id}`
          : '')
      : '';

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 pb-10">
      <header className="sticky top-0 z-20 border-b border-slate-800 bg-slate-950/95 backdrop-blur">
        <div className="max-w-3xl mx-auto px-3 py-3 flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-emerald-400">
              Cổng Trọng Tài
            </p>
            <h1 className="text-sm sm:text-base font-extrabold text-white truncate">
              {me.referee.fullName}
            </h1>
            <p className="text-[11px] text-slate-400 truncate">
              {me.referee.phone || me.referee.email || ''}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setReloadKey((key) => key + 1)}
            className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 hover:text-white cursor-pointer"
            title="Tải lại"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 px-3 h-9 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold cursor-pointer"
            data-testid="referee-portal-logout"
          >
            <LogOut className="w-3.5 h-3.5" />
            Đăng xuất
          </button>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-3 py-4 space-y-3">
        {backToTournamentPath && (
          <button
            type="button"
            onClick={() => navigateApp(backToTournamentPath)}
            className="w-full h-10 rounded-xl border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-200 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
            data-testid="referee-back-to-tournament"
          >
            <ArrowLeft className="w-4 h-4" />
            Quay lại giải đấu
          </button>
        )}
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
            <Trophy className="w-4 h-4 text-emerald-400" />
            Giải đấu được phân công ({me.tournaments.length})
          </h2>
        </div>

        {me.tournaments.length === 0 ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-900 p-6 text-center space-y-2">
            <p className="text-sm font-bold text-slate-200">Chưa có giải đấu nào</p>
            <p className="text-xs text-slate-400">
              Hãy mở link mời trọng tài do Admin CLB gửi để tham gia giải đấu.
            </p>
          </div>
        ) : (
          <ul className="space-y-2">
            {me.tournaments.map((tournament) => (
              <li key={tournament.id}>
                <button
                  type="button"
                  onClick={() => navigateApp(`/referee/tournament/${tournament.id}`)}
                  className="w-full text-left rounded-2xl border border-slate-800 bg-slate-900 hover:border-emerald-500/40 hover:bg-slate-900/80 p-3.5 flex items-center gap-3 transition cursor-pointer"
                  data-testid={`referee-tournament-${tournament.id}`}
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-white text-sm break-words">
                        {tournament.name}
                      </span>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-black uppercase tracking-wide ${
                          STATUS_STYLES[tournament.status] || STATUS_STYLES.draft
                        }`}
                      >
                        {STATUS_LABELS[tournament.status] || tournament.status}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400">
                      {tournament.clubName} · {tournament.sport}
                      {tournament.startDate ? ` · ${tournament.startDate}` : ''}
                      {tournament.endDate ? ` → ${tournament.endDate}` : ''}
                    </p>
                  </div>
                  <ChevronRight className="w-5 h-5 text-slate-500 shrink-0" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
};
