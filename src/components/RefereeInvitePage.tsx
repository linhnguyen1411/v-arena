import React, { useEffect, useState } from 'react';
import { AlertTriangle, ChevronLeft, LogIn, ShieldCheck, UserPlus } from 'lucide-react';
import { api } from '../services/api.ts';
import type { PublicConfig, RefereeInviteInfo } from '../types/index.ts';
import { GoogleSignInButton } from './GoogleSignInButton.tsx';
import { clearRefereeSession, getRefereeSession, navigateApp, setRefereeSession } from '../utils/refereeSession.ts';

interface RefereeInvitePageProps {
  token: string;
}

const STATUS_LABELS: Record<string, string> = {
  scheduled: 'Sắp diễn ra',
  ongoing: 'Đang diễn ra',
  completed: 'Đã kết thúc',
  draft: 'Bản nháp',
};

export const RefereeInvitePage: React.FC<RefereeInvitePageProps> = ({ token }) => {
  const [invite, setInvite] = useState<RefereeInviteInfo | null>(null);
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [joining, setJoining] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mode, setMode] = useState<'register' | 'login'>('register');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    Promise.all([
      api.getRefereeInvite(token),
      api.getPublicConfig().catch(() => null),
    ])
      .then(async ([info, cfg]) => {
        if (cancelled) return;
        setInvite(info);
        setConfig(cfg);
        const session = getRefereeSession();
        if (session) {
          setJoining(true);
          try {
            await api.acceptRefereeInvite(token, session);
            if (!cancelled) navigateApp(`/referee/tournament/${info.tournamentId}`);
            return;
          } catch (err: any) {
            if (cancelled) return;
            setJoining(false);
            if (err?.status === 401) {
              clearRefereeSession();
            } else {
              setActionError(err?.message || 'Không thể tham gia làm trọng tài cho giải này.');
            }
          }
        }
        if (!cancelled) setLoading(false);
      })
      .catch((err: any) => {
        if (cancelled) return;
        setLoadError(err?.message || 'Link mời trọng tài không hợp lệ hoặc đã hết hiệu lực.');
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!invite || busy) return;
    setActionError(null);
    if (mode === 'register' && !fullName.trim()) {
      setActionError('Vui lòng nhập họ tên trọng tài.');
      return;
    }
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
      const res =
        mode === 'register'
          ? await api.refereeRegister({
              fullName: fullName.trim(),
              phone: phone.trim(),
              password,
              inviteToken: token,
            })
          : await api.refereeLogin({
              phone: phone.trim(),
              password,
              inviteToken: token,
            });
      setRefereeSession(res.token);
      navigateApp(`/referee/tournament/${invite.tournamentId}`);
    } catch (err: any) {
      setActionError(
        err?.message ||
          (mode === 'register'
            ? 'Không thể đăng ký tài khoản trọng tài.'
            : 'Không thể đăng nhập trọng tài.')
      );
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleCredential = async (credential: string) => {
    if (!invite || busy) return;
    setActionError(null);
    setBusy(true);
    try {
      const res = await api.refereeGoogle({ credential, inviteToken: token });
      setRefereeSession(res.token);
      navigateApp(`/referee/tournament/${invite.tournamentId}`);
    } catch (err: any) {
      setActionError(err?.message || 'Không thể đăng nhập bằng Google.');
    } finally {
      setBusy(false);
    }
  };

  const cardShell = (content: React.ReactNode) => (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
      <div className="w-full max-w-md">{content}</div>
    </div>
  );

  if (loading || joining) {
    return cardShell(
      <div className="flex flex-col items-center gap-3 py-16">
        <div className="w-10 h-10 rounded-full border-4 border-emerald-500/20 border-t-emerald-500 animate-spin" />
        <p className="text-sm text-slate-400">
          {joining ? 'Đang tham gia giải với tài khoản trọng tài…' : 'Đang tải link mời trọng tài…'}
        </p>
      </div>
    );
  }

  if (loadError || !invite) {
    return cardShell(
      <div
        className="rounded-2xl border border-rose-500/30 bg-slate-900 p-6 text-center space-y-4"
        data-testid="referee-invite-load-error"
      >
        <div className="w-12 h-12 mx-auto rounded-2xl bg-rose-500/15 border border-rose-500/30 text-rose-400 flex items-center justify-center">
          <AlertTriangle className="w-6 h-6" />
        </div>
        <h1 className="font-display text-xl font-extrabold uppercase text-white">
          Link Mời Không Hợp Lệ
        </h1>
        <p className="text-sm text-rose-300">{loadError}</p>
        <button
          type="button"
          onClick={() => navigateApp('/referee')}
          className="w-full py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 text-sm font-bold cursor-pointer"
        >
          Về trang đăng nhập trọng tài
        </button>
      </div>
    );
  }

  const completed = invite.status === 'completed';
  const googleReady = Boolean(config?.googleEnabled && config?.googleClientId);

  return cardShell(
    <div className="rounded-2xl border border-slate-800 bg-slate-900 p-5 sm:p-6 space-y-5 shadow-2xl">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-[0.18em] text-emerald-400">
          <ShieldCheck className="w-4 h-4" />
          Link Mời Trọng Tài
        </span>
        <span className="rounded-full border border-slate-700 bg-slate-950/60 px-2.5 py-1 text-[11px] font-bold text-slate-300">
          {STATUS_LABELS[invite.status] || invite.status}
        </span>
      </div>

      <div className="space-y-1">
        <h1 className="font-display text-2xl font-extrabold uppercase text-white leading-tight">
          {invite.tournamentName}
        </h1>
        <p className="text-xs text-slate-400">
          {invite.clubName} · {invite.sport}
          {invite.startDate ? ` · ${invite.startDate}` : ''}
          {invite.endDate ? ` → ${invite.endDate}` : ''}
        </p>
      </div>

      <p className="text-xs text-slate-400 leading-relaxed">
        Đăng nhập hoặc đăng ký tài khoản trọng tài để bắt đầu trận, nhập điểm và chốt tỉ số tất cả
        trận đấu của giải này. Link mời dùng chung cho cả giải.
      </p>

      {completed && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-xs font-semibold text-amber-200">
          Giải đấu đã kết thúc, không thể tham gia làm trọng tài.
        </div>
      )}

      <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-950/70 p-1 border border-slate-800">
        <button
          type="button"
          onClick={() => {
            setMode('register');
            setActionError(null);
          }}
          className={`h-10 rounded-lg text-xs font-black inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
            mode === 'register'
              ? 'bg-emerald-500 text-slate-950'
              : 'text-slate-300 hover:bg-slate-800'
          }`}
          data-testid="referee-tab-register"
        >
          <UserPlus className="w-4 h-4" />
          Đăng ký
        </button>
        <button
          type="button"
          onClick={() => {
            setMode('login');
            setActionError(null);
          }}
          className={`h-10 rounded-lg text-xs font-black inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
            mode === 'login'
              ? 'bg-emerald-500 text-slate-950'
              : 'text-slate-300 hover:bg-slate-800'
          }`}
          data-testid="referee-tab-login"
        >
          <LogIn className="w-4 h-4" />
          Đăng nhập
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-3">
        {mode === 'register' && (
          <label className="block space-y-1">
            <span className="text-xs font-bold text-slate-300">Họ và tên</span>
            <input
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="VD: Nguyễn Văn A"
              autoComplete="name"
              disabled={completed || busy}
              className="w-full h-11 rounded-xl border border-slate-700 bg-slate-950/70 px-3 text-sm text-white placeholder:text-slate-600 focus:outline-none focus:border-emerald-500 disabled:opacity-50"
              data-testid="referee-register-fullname"
            />
          </label>
        )}
        <label className="block space-y-1">
          <span className="text-xs font-bold text-slate-300">Số điện thoại</span>
          <input
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="VD: 0912345678"
            autoComplete="tel"
            disabled={completed || busy}
            className="w-full h-11 rounded-xl border border-slate-700 bg-slate-950/70 px-3 text-sm text-white placeholder:text-slate-600 focus:outline-none focus:border-emerald-500 disabled:opacity-50"
            data-testid={mode === 'register' ? 'referee-register-phone' : 'referee-login-phone'}
          />
        </label>
        <label className="block space-y-1">
          <span className="text-xs font-bold text-slate-300">Mật khẩu</span>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={mode === 'register' ? 'Ít nhất 6 ký tự' : 'Mật khẩu của bạn'}
            autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
            disabled={completed || busy}
            className="w-full h-11 rounded-xl border border-slate-700 bg-slate-950/70 px-3 text-sm text-white placeholder:text-slate-600 focus:outline-none focus:border-emerald-500 disabled:opacity-50"
            data-testid={mode === 'register' ? 'referee-register-password' : 'referee-login-password'}
          />
        </label>

        {actionError && (
          <div
            className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2.5 text-xs font-semibold text-rose-200 flex items-start gap-2"
            data-testid="referee-invite-error"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{actionError}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={completed || busy}
          className="w-full h-12 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm font-black inline-flex items-center justify-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer"
          data-testid={mode === 'register' ? 'referee-register-submit' : 'referee-login-submit'}
        >
          {busy
            ? 'Đang xử lý…'
            : mode === 'register'
              ? 'Đăng Ký & Tham Gia Giải'
              : 'Đăng Nhập & Tham Gia Giải'}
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
            Đăng nhập Google chưa được cấu hình trên hệ thống. Vui lòng đăng nhập bằng số điện thoại
            và mật khẩu.
          </div>
        )}
      </div>

      <div className="pt-1 border-t border-slate-800 flex items-center justify-between gap-2 text-xs">
        <button
          type="button"
          onClick={() => navigateApp('/referee')}
          className="inline-flex items-center gap-1 text-slate-400 hover:text-white font-semibold cursor-pointer"
        >
          <ChevronLeft className="w-4 h-4" />
          Trang trọng tài
        </button>
        {invite.clubSlug && (
          <button
            type="button"
            onClick={() => navigateApp(`/${invite.clubSlug}`)}
            className="text-slate-400 hover:text-white font-semibold cursor-pointer"
          >
            Về CLB
          </button>
        )}
      </div>
    </div>
  );
};
