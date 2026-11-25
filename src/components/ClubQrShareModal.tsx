import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { Club } from '../types/index.ts';
import { api } from '../services/api.ts';
import { encodeClubJoinKey } from '../lib/qr-join.ts';
import {
  Check,
  Copy,
  Download,
  KeyRound,
  QrCode,
  Smartphone,
  X,
} from 'lucide-react';

interface ClubQrShareModalProps {
  club: Club;
  isOpen: boolean;
  onClose: () => void;
}

export const ClubQrShareModal: React.FC<ClubQrShareModalProps> = ({ club, isOpen, onClose }) => {
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [includeAutoKey, setIncludeAutoKey] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [verifiedPassword, setVerifiedPassword] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setIncludeAutoKey(false);
    setPasswordInput('');
    setVerifiedPassword(null);
    setError(null);
    setCopied(false);
    setQrDataUrl('');
  }, [club.id, isOpen]);

  const joinUrl = useMemo(() => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const base = `${origin}/${club.slug}`;
    if (includeAutoKey && verifiedPassword) {
      return `${base}?key=${encodeURIComponent(encodeClubJoinKey(verifiedPassword))}`;
    }
    return base;
  }, [club.slug, includeAutoKey, verifiedPassword]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    QRCode.toDataURL(joinUrl, {
      width: 480,
      margin: 2,
      color: { dark: '#020617', light: '#FFFFFF' },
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
  }, [isOpen, joinUrl]);

  if (!isOpen) return null;

  const handleVerifyPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!passwordInput.trim()) {
      setError('Nhập mật khẩu xem CLB để gắn vào mã QR');
      return;
    }
    try {
      setVerifying(true);
      await api.verifyClubViewPassword(club.id, passwordInput);
      setVerifiedPassword(passwordInput);
      setIncludeAutoKey(true);
      setPasswordInput('');
    } catch (err: any) {
      setError(err?.message || 'Mật khẩu CLB không đúng');
    } finally {
      setVerifying(false);
    }
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(joinUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const handleDownload = () => {
    if (!qrDataUrl) return;
    const link = document.createElement('a');
    link.href = qrDataUrl;
    link.download = `qr-${club.slug}${includeAutoKey && verifiedPassword ? '-vao-nhanh' : ''}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-700/80 rounded-2xl w-full max-w-sm p-5 space-y-4 shadow-2xl max-h-[92vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-2 border-b border-slate-800 pb-3">
          <div className="min-w-0">
            <h3 className="text-base font-extrabold text-white flex items-center gap-2">
              <QrCode className="w-5 h-5 text-emerald-400 shrink-0" />
              <span className="truncate">QR Vào CLB</span>
            </h3>
            <span className="text-xs font-mono text-emerald-400 block truncate">/{club.slug}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition cursor-pointer shrink-0"
            title="Đóng"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="bg-white rounded-2xl p-3.5 mx-auto w-fit shadow-xl border-2 border-emerald-500/30 text-center">
          {qrDataUrl ? (
            <img src={qrDataUrl} alt={`Mã QR tham gia ${club.name}`} className="w-48 h-48 block mx-auto" />
          ) : (
            <div className="w-48 h-48 flex items-center justify-center text-slate-500 text-xs">
              Đang tạo mã QR...
            </div>
          )}
          <div className="mt-1.5 text-[11px] font-mono font-bold text-slate-900">/{club.slug}</div>
          {includeAutoKey && verifiedPassword && (
            <div className="text-[10px] font-bold text-emerald-700 mt-0.5">Quét là vào xem ngay</div>
          )}
        </div>

        <div className="flex items-start gap-2 text-[11px] text-slate-400 bg-slate-950/60 border border-slate-800 rounded-xl px-3 py-2">
          <Smartphone className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          <span>
            In hoặc dán mã này tại sân. Thành viên quét bằng camera điện thoại để mở trang CLB
            {includeAutoKey && verifiedPassword ? ' và vào xem ngay.' : ' (nhập mật khẩu xem CLB).'}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={handleCopyLink}
            className="py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer"
          >
            {copied ? (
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
            onClick={handleDownload}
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
            {verifiedPassword && (
              <button
                type="button"
                onClick={() => setIncludeAutoKey((v) => !v)}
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

          {!verifiedPassword ? (
            <form onSubmit={handleVerifyPassword} className="space-y-1.5">
              <div className="flex gap-1.5">
                <input
                  type="password"
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  placeholder="Nhập mật khẩu xem CLB..."
                  className="flex-1 min-w-0 bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                />
                <button
                  type="submit"
                  disabled={verifying}
                  className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold transition cursor-pointer shrink-0 disabled:opacity-50"
                >
                  {verifying ? '...' : 'Gắn mã'}
                </button>
              </div>
              {error && <p className="text-[11px] text-rose-400 font-medium">{error}</p>}
            </form>
          ) : (
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>{includeAutoKey ? 'Quét là vào thẳng, không cần nhập mật khẩu.' : 'Quét sẽ mở trang nhập mật khẩu.'}</span>
              <button
                type="button"
                onClick={() => {
                  setVerifiedPassword(null);
                  setIncludeAutoKey(false);
                  setPasswordInput('');
                }}
                className="text-slate-400 hover:text-rose-400 underline ml-2 shrink-0 cursor-pointer"
              >
                Gỡ
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
