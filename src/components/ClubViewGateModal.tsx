import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { Club } from '../types/index.ts';
import { api } from '../services/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { encodeClubJoinKey } from '../lib/qr-join.ts';
import {
  Lock,
  Eye,
  EyeOff,
  X,
  ShieldAlert,
  ShieldCheck,
  QrCode,
  Copy,
  Check,
  Download,
  KeyRound,
  ArrowLeft,
} from 'lucide-react';

interface ClubViewGateModalProps {
  club: Club;
  isOpen: boolean;
  onClose: () => void;
  onOpenAdminLogin: () => void;
  initialError?: string | null;
}

export const ClubViewGateModal: React.FC<ClubViewGateModalProps> = ({
  club,
  isOpen,
  onClose,
  onOpenAdminLogin,
  initialError = null,
}) => {
  const { setClubViewSession } = useAuth();
  const [showQrView, setShowQrView] = useState(false);

  // Member View Password state (entered via /{slug} or QR)
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(initialError);
  const [submitting, setSubmitting] = useState(false);

  // QR generator state
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [includeAutoKey, setIncludeAutoKey] = useState(false);
  const [qrPasswordInput, setQrPasswordInput] = useState('');
  const [verifiedJoinPassword, setVerifiedJoinPassword] = useState<string | null>(null);
  const [qrKeyError, setQrKeyError] = useState<string | null>(null);
  const [verifyingQrKey, setVerifyingQrKey] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  useEffect(() => {
    setErrorMsg(initialError);
  }, [initialError, club.id]);

  useEffect(() => {
    setShowQrView(false);
    setErrorMsg(null);
    setIncludeAutoKey(false);
    setQrPasswordInput('');
    setVerifiedJoinPassword(null);
    setQrKeyError(null);
    setCopiedLink(false);
  }, [club.id]);

  const joinUrl = useMemo(() => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const base = `${origin}/${club.slug}`;
    if (includeAutoKey && verifiedJoinPassword) {
      return `${base}?key=${encodeURIComponent(encodeClubJoinKey(verifiedJoinPassword))}`;
    }
    return base;
  }, [club.slug, includeAutoKey, verifiedJoinPassword]);

  useEffect(() => {
    if (!isOpen || !showQrView) return;
    let cancelled = false;
    QRCode.toDataURL(joinUrl, {
      width: 240,
      margin: 2,
      color: {
        dark: '#020617',
        light: '#FFFFFF',
      },
      errorCorrectionLevel: 'M',
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch((err) => {
        console.error('Failed to generate club QR code:', err);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, showQrView, joinUrl]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!password.trim()) {
      setErrorMsg('Vui lòng nhập mật khẩu CLB');
      return;
    }

    try {
      setSubmitting(true);
      const { viewToken } = await api.verifyClubViewPassword(club.id, password);
      setClubViewSession(club.id, viewToken);
      setPassword('');
    } catch (err: any) {
      setErrorMsg(err.message || 'Mật khẩu câu lạc bộ không đúng');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyQrPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setQrKeyError(null);
    if (!qrPasswordInput.trim()) {
      setQrKeyError('Nhập mật khẩu CLB để gắn vào mã QR');
      return;
    }
    try {
      setVerifyingQrKey(true);
      await api.verifyClubViewPassword(club.id, qrPasswordInput);
      setVerifiedJoinPassword(qrPasswordInput);
      setIncludeAutoKey(true);
    } catch (err: any) {
      setQrKeyError(err.message || 'Mật khẩu CLB không đúng');
    } finally {
      setVerifyingQrKey(false);
    }
  };

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(joinUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      setCopiedLink(false);
    }
  };

  const handleDownloadQr = () => {
    if (!qrDataUrl) return;
    const link = document.createElement('a');
    link.href = qrDataUrl;
    link.download = `qr-${club.slug}${includeAutoKey && verifiedJoinPassword ? '-vao-nhanh' : ''}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-700/80 rounded-2xl w-full max-w-sm p-5 space-y-4 shadow-2xl animate-in zoom-in-95 duration-200 max-h-[92vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-2 border-b border-slate-800 pb-3">
          <div className="min-w-0">
            <h3 className="text-base sm:text-lg font-extrabold text-white truncate">
              {club.name}
            </h3>
            <span className="text-xs font-mono text-emerald-400 block truncate">
              /{club.slug}
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setShowQrView(prev => !prev)}
              className={`p-1.5 rounded-lg transition cursor-pointer ${
                showQrView
                  ? 'bg-emerald-500/20 text-emerald-400'
                  : 'text-slate-400 hover:text-emerald-400 hover:bg-slate-800'
              }`}
              title={showQrView ? 'Quay lại nhập mật khẩu' : 'Mã QR vào CLB tại sân'}
            >
              <QrCode className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition cursor-pointer"
              title="Đóng"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {!showQrView ? (
          <>
            {errorMsg && (
              <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs font-semibold flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0 text-rose-400" />
                <span>{errorMsg}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="text-xs font-bold text-slate-300 flex items-center gap-1.5 mb-1.5">
                  <Lock className="w-3.5 h-3.5 text-amber-400" />
                  <span>Mật Khẩu CLB (Chỉ xem)</span>
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoFocus
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Nhập mật khẩu do Admin cấp..."
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl pl-3.5 pr-10 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-2.5 top-2.5 text-slate-400 hover:text-white p-0.5 cursor-pointer"
                    tabIndex={-1}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold transition cursor-pointer"
                >
                  Đóng
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="flex-1 px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs sm:text-sm font-black transition cursor-pointer disabled:opacity-50"
                >
                  {submitting ? 'Đang kiểm tra...' : 'Mở Khóa Xem CLB'}
                </button>
              </div>
            </form>

            <div className="pt-2 border-t border-slate-800 text-center">
              <button
                type="button"
                onClick={onOpenAdminLogin}
                className="text-[11px] text-slate-400 hover:text-emerald-400 font-semibold inline-flex items-center gap-1 transition cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Admin CLB? Đăng nhập tài khoản quản trị</span>
              </button>
            </div>
          </>
        ) : (
          <div className="space-y-3.5">
            <div className="bg-white rounded-2xl p-3.5 mx-auto w-fit shadow-xl border-2 border-emerald-500/30 text-center">
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt={`Mã QR tham gia ${club.name}`}
                  className="w-44 h-44 block mx-auto"
                />
              ) : (
                <div className="w-44 h-44 flex items-center justify-center text-slate-500 text-xs">
                  Đang tạo mã QR...
                </div>
              )}
              <div className="mt-1.5 text-[11px] font-mono font-bold text-slate-900">
                /{club.slug}
              </div>
              {includeAutoKey && verifiedJoinPassword && (
                <div className="text-[10px] font-bold text-emerald-700 mt-0.5">
                  Quét để mở khóa xem ngay
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleCopyUrl}
                className="py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                {copiedLink ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    <span className="text-emerald-400">Đã sao chép</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Sao chép link</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleDownloadQr}
                disabled={!qrDataUrl}
                className="py-2 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Tải ảnh QR</span>
              </button>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-950 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-200">
                  <KeyRound className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span>QR mở khóa 1 chạm</span>
                </div>
                {verifiedJoinPassword && (
                  <button
                    type="button"
                    onClick={() => setIncludeAutoKey(prev => !prev)}
                    className={`text-[11px] font-bold px-2 py-0.5 rounded-md cursor-pointer transition ${
                      includeAutoKey
                        ? 'bg-emerald-500/20 text-emerald-400'
                        : 'bg-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    {includeAutoKey ? 'Đang bật' : 'Đang tắt'}
                  </button>
                )}
              </div>

              {!verifiedJoinPassword ? (
                <form onSubmit={handleVerifyQrPassword} className="space-y-1.5">
                  <div className="flex gap-1.5">
                    <input
                      type="password"
                      value={qrPasswordInput}
                      onChange={(e) => setQrPasswordInput(e.target.value)}
                      placeholder="Nhập mật khẩu CLB để gắn..."
                      className="flex-1 min-w-0 bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                    />
                    <button
                      type="submit"
                      disabled={verifyingQrKey}
                      className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold transition cursor-pointer shrink-0 disabled:opacity-50"
                    >
                      {verifyingQrKey ? '...' : 'Gắn mã'}
                    </button>
                  </div>
                  {qrKeyError && (
                    <p className="text-[11px] text-rose-400 font-medium">{qrKeyError}</p>
                  )}
                </form>
              ) : (
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>{includeAutoKey ? 'Quét để vào thẳng trang xem.' : 'Quét để mở trang nhập mật khẩu.'}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setVerifiedJoinPassword(null);
                      setIncludeAutoKey(false);
                      setQrPasswordInput('');
                    }}
                    className="text-slate-400 hover:text-rose-400 underline ml-2 shrink-0 cursor-pointer"
                  >
                    Gỡ
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowQrView(false)}
              className="w-full py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Quay lại nhập mật khẩu</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
