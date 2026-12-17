import React, { useCallback, useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { Club, JoinTokenRow } from '../types/index.ts';
import { api } from '../services/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { AlertTriangle, KeyRound, Loader2, ShieldOff, Trash2 } from 'lucide-react';

const TTL_OPTIONS = [
  { value: 15, label: '15 phút' },
  { value: 30, label: '30 phút' },
  { value: 60, label: '1 giờ' },
  { value: 120, label: '2 giờ' },
  { value: 480, label: '8 giờ' },
];

export function formatTokenTime(value: string | null | undefined): string {
  if (!value) return '—';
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
}

export function useClubQrShare(club: Club, isOpen: boolean) {
  const { getAuthTokenForClub } = useAuth();
  const adminToken = getAuthTokenForClub(club.id);
  const canCreateJoinToken = Boolean(adminToken);

  const [qrDataUrl, setQrDataUrl] = useState('');
  const [activeJoinToken, setActiveJoinToken] = useState<string | null>(null);
  const [activeJoinTokenId, setActiveJoinTokenId] = useState<number | null>(null);
  const [createdExpiresAt, setCreatedExpiresAt] = useState<string | null>(null);
  const [ttlMinutes, setTtlMinutes] = useState(60);
  const [tokens, setTokens] = useState<JoinTokenRow[]>([]);
  const [loadingTokens, setLoadingTokens] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const baseUrl = useMemo(() => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    return `${origin}/${club.slug}`;
  }, [club.slug]);

  const joinUrl = useMemo(() => {
    if (!activeJoinToken) return baseUrl;
    return `${baseUrl}?join=${encodeURIComponent(activeJoinToken)}`;
  }, [baseUrl, activeJoinToken]);

  useEffect(() => {
    setActiveJoinToken(null);
    setActiveJoinTokenId(null);
    setCreatedExpiresAt(null);
    setTokens([]);
    setError(null);
    setCopied(false);
    setQrDataUrl('');
  }, [club.id]);

  useEffect(() => {
    if (!isOpen) {
      setActiveJoinToken(null);
      setActiveJoinTokenId(null);
      setCreatedExpiresAt(null);
      setCopied(false);
    }
  }, [isOpen]);

  const refreshTokens = useCallback(async () => {
    if (!adminToken) return;
    setLoadingTokens(true);
    try {
      const list = await api.listJoinTokens(club.id, adminToken);
      setTokens(list);
    } catch (err: any) {
      setError(err?.message || 'Không thể tải danh sách mã vào nhanh');
    } finally {
      setLoadingTokens(false);
    }
  }, [adminToken, club.id]);

  useEffect(() => {
    if (!isOpen || !adminToken) return;
    refreshTokens();
  }, [isOpen, adminToken, refreshTokens]);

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

  const createJoinToken = async () => {
    if (!adminToken || creating) return;
    setError(null);
    setCreating(true);
    try {
      const created = await api.createJoinToken(club.id, ttlMinutes, adminToken);
      setActiveJoinToken(created.token);
      setActiveJoinTokenId(created.id);
      setCreatedExpiresAt(created.expiresAt);
      setCopied(false);
      await refreshTokens();
    } catch (err: any) {
      setError(err?.message || 'Không thể tạo mã vào nhanh');
    } finally {
      setCreating(false);
    }
  };

  const revokeJoinToken = async (tokenId: number) => {
    if (!adminToken) return;
    setError(null);
    try {
      await api.revokeJoinToken(club.id, tokenId, adminToken);
      if (activeJoinTokenId === tokenId) {
        setActiveJoinToken(null);
        setActiveJoinTokenId(null);
        setCreatedExpiresAt(null);
      }
      await refreshTokens();
    } catch (err: any) {
      setError(err?.message || 'Không thể thu hồi mã vào nhanh');
    }
  };

  const clearActiveJoinToken = () => {
    setActiveJoinToken(null);
    setActiveJoinTokenId(null);
    setCreatedExpiresAt(null);
    setCopied(false);
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(joinUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const downloadQr = () => {
    if (!qrDataUrl) return;
    const link = document.createElement('a');
    link.href = qrDataUrl;
    link.download = `qr-${club.slug}${activeJoinToken ? '-vao-nhanh' : ''}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return {
    qrDataUrl,
    joinUrl,
    baseUrl,
    activeJoinToken,
    createdExpiresAt,
    ttlMinutes,
    setTtlMinutes,
    tokens,
    loadingTokens,
    creating,
    error,
    copied,
    canCreateJoinToken,
    createJoinToken,
    revokeJoinToken,
    clearActiveJoinToken,
    copyLink,
    downloadQr,
  };
}

interface ClubJoinTokenControlsProps {
  club: Club;
  qr: ReturnType<typeof useClubQrShare>;
}

export const ClubJoinTokenControls: React.FC<ClubJoinTokenControlsProps> = ({ club, qr }) => {
  const activeTokens = qr.tokens.filter((token) => token.active);

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950 p-3 space-y-2.5">
      <div className="flex items-center gap-1.5 text-xs font-bold text-slate-200">
        <KeyRound className="w-3.5 h-3.5 text-amber-400 shrink-0" />
        <span>QR vào nhanh có thời hạn (tùy chọn)</span>
      </div>

      {qr.activeJoinToken ? (
        <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 px-2.5 py-2 text-[11px] text-amber-200 space-y-1">
          <div className="font-bold">Đang hiển thị QR vào nhanh — không cần nhập mật khẩu CLB.</div>
          <div>Hết hạn lúc: {formatTokenTime(qr.createdExpiresAt)}</div>
          <button
            type="button"
            onClick={qr.clearActiveJoinToken}
            className="text-amber-300 hover:text-white underline cursor-pointer"
          >
            Quay lại QR thường (yêu cầu mật khẩu)
          </button>
        </div>
      ) : (
        <p className="text-[11px] text-slate-400">
          QR mặc định chỉ mở trang /{club.slug} và yêu cầu nhập mật khẩu xem CLB. Mã QR không bao giờ chứa mật khẩu CLB.
        </p>
      )}

      {!qr.canCreateJoinToken ? (
        <div className="flex items-start gap-2 text-[11px] text-slate-400">
          <ShieldOff className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-0.5" />
          <span>Đăng nhập Admin CLB để tạo mã vào nhanh có thời hạn và thu hồi được.</span>
        </div>
      ) : (
        <>
          <div className="flex items-start gap-2 rounded-lg bg-rose-500/10 border border-rose-500/30 px-2.5 py-2 text-[11px] text-rose-200">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-rose-300" />
            <span>
              Cảnh báo: mã vào nhanh cho phép người nhận xem dữ liệu CLB mà không cần mật khẩu cho đến khi hết hạn hoặc bị
              thu hồi. Không chia sẻ công khai.
            </span>
          </div>

          <div className="flex gap-1.5">
            <select
              value={qr.ttlMinutes}
              onChange={(e) => qr.setTtlMinutes(Number(e.target.value))}
              aria-label="Thời hạn mã vào nhanh"
              className="flex-1 min-w-0 bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500"
            >
              {TTL_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  Hiệu lực {option.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={qr.createJoinToken}
              disabled={qr.creating}
              className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold transition cursor-pointer shrink-0 disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              {qr.creating && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Tạo mã vào nhanh
            </button>
          </div>

          {qr.error && <p className="text-[11px] text-rose-400 font-medium">{qr.error}</p>}

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-500">
              <span>Mã đang hiệu lực ({activeTokens.length})</span>
              {qr.loadingTokens && <Loader2 className="w-3 h-3 animate-spin" />}
            </div>
            {activeTokens.slice(0, 5).map((token) => (
              <div
                key={token.id}
                className="flex items-center justify-between gap-2 rounded-lg bg-slate-900 border border-slate-800 px-2.5 py-1.5"
              >
                <div className="min-w-0 text-[11px]">
                  <div className="text-slate-200 font-semibold truncate">
                    Hết hạn: {formatTokenTime(token.expiresAt)}
                  </div>
                  <div className="text-slate-500 truncate">Tạo bởi {token.createdBy}</div>
                </div>
                <button
                  type="button"
                  onClick={() => qr.revokeJoinToken(token.id)}
                  className="px-2 py-1 rounded-md bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 text-[10px] font-bold flex items-center gap-1 transition cursor-pointer shrink-0"
                >
                  <Trash2 className="w-3 h-3" />
                  Thu hồi
                </button>
              </div>
            ))}
            {!activeTokens.length && !qr.loadingTokens && (
              <p className="text-[11px] text-slate-500">Chưa có mã vào nhanh nào đang hiệu lực.</p>
            )}
          </div>
        </>
      )}
    </div>
  );
};
