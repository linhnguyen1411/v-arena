import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext.tsx';
import { useClub } from '../context/ClubContext.tsx';
import { api, getApiErrorMessage } from '../services/api.ts';
import { TournamentRefereeInviteAdmin, TournamentRefereeRow } from '../types/index.ts';
import {
  AlertCircle,
  Check,
  Copy,
  Link2,
  Loader2,
  RefreshCw,
  ShieldCheck,
  UserMinus,
} from 'lucide-react';

function formatDateTimeVn(value?: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
}

interface TournamentRefereePanelProps {
  tournamentId: number;
  onRefereesChanged?: () => void;
}

export const TournamentRefereePanel: React.FC<TournamentRefereePanelProps> = ({
  tournamentId,
  onRefereesChanged,
}) => {
  const { activeClub } = useClub();
  const { getAuthTokenForClub } = useAuth();
  const adminToken = activeClub ? getAuthTokenForClub(activeClub.id) : undefined;

  const [data, setData] = useState<TournamentRefereeInviteAdmin | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<'create' | 'revoke' | 'remove' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirm, setConfirm] = useState<
    { type: 'rotate' | 'revoke' } | { type: 'remove'; referee: TournamentRefereeRow } | null
  >(null);

  const load = useCallback(async () => {
    if (!adminToken) {
      setLoading(false);
      setError('Cần đăng nhập Admin CLB để quản lý link mời trọng tài.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const payload = await api.getTournamentRefereeInvite(tournamentId, adminToken);
      setData(payload);
    } catch (err) {
      console.error('[referee-invite] Không tải được link mời trọng tài:', {
        tournamentId,
        error: err,
      });
      setError(getApiErrorMessage(err, 'Không thể tải link mời trọng tài.'));
    } finally {
      setLoading(false);
    }
  }, [tournamentId, adminToken]);

  useEffect(() => {
    setData(null);
    setConfirm(null);
    setCopied(false);
    setNotice(null);
    void load();
  }, [load]);

  const fullInviteUrl =
    data?.inviteUrl && typeof window !== 'undefined'
      ? `${window.location.origin}${data.inviteUrl}`
      : '';

  const runCreate = async () => {
    if (!adminToken || busy) return;
    setBusy('create');
    setError(null);
    setNotice(null);
    try {
      const payload = await api.createTournamentRefereeInvite(tournamentId, adminToken);
      setData(payload);
      setConfirm(null);
      setCopied(false);
      setNotice(
        payload.active ? 'Đã tạo link mời trọng tài cho giải.' : 'Chưa thể tạo link mời trọng tài.'
      );
    } catch (err) {
      console.error('[referee-invite] Không tạo được link mời trọng tài:', {
        tournamentId,
        error: err,
      });
      setError(getApiErrorMessage(err, 'Không thể tạo link mời trọng tài.'));
    } finally {
      setBusy(null);
    }
  };

  const runRevoke = async () => {
    if (!adminToken || busy) return;
    setBusy('revoke');
    setError(null);
    setNotice(null);
    try {
      const payload = await api.revokeTournamentRefereeInvite(tournamentId, adminToken);
      setData(payload);
      setConfirm(null);
      setCopied(false);
      setNotice('Đã thu hồi link mời trọng tài.');
    } catch (err) {
      console.error('[referee-invite] Không thu hồi được link mời trọng tài:', {
        tournamentId,
        error: err,
      });
      setError(getApiErrorMessage(err, 'Không thể thu hồi link mời trọng tài.'));
    } finally {
      setBusy(null);
    }
  };

  const runRemove = async (referee: TournamentRefereeRow) => {
    if (!adminToken || busy) return;
    setBusy('remove');
    setError(null);
    setNotice(null);
    try {
      await api.removeTournamentReferee(tournamentId, referee.refereeId, adminToken);
      const refreshed = await api.getTournamentRefereeInvite(tournamentId, adminToken);
      setData(refreshed);
      setConfirm(null);
      setNotice(`Đã gỡ trọng tài ${referee.fullName} khỏi giải.`);
      onRefereesChanged?.();
    } catch (err) {
      console.error('[referee-invite] Không gỡ được trọng tài khỏi giải:', {
        tournamentId,
        refereeId: referee.refereeId,
        error: err,
      });
      setError(getApiErrorMessage(err, 'Không thể gỡ trọng tài khỏi giải.'));
    } finally {
      setBusy(null);
    }
  };

  const copyLink = async () => {
    if (!fullInviteUrl) return;
    setError(null);
    try {
      await navigator.clipboard.writeText(fullInviteUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Không thể sao chép tự động. Vui lòng bôi đen và sao chép link thủ công.');
    }
  };

  const referees = data?.referees || [];
  const activeRefereeCount = referees.filter((r) => r.active).length;

  return (
    <div
      className="bg-slate-900/90 rounded-2xl border border-slate-800 p-5 sm:p-6 space-y-4"
      data-testid="tournament-referee-panel"
    >
      <div className="flex items-start gap-2.5">
        <div className="w-9 h-9 rounded-xl bg-sky-500/15 border border-sky-500/30 text-sky-300 flex items-center justify-center shrink-0">
          <Link2 className="w-5 h-5" />
        </div>
        <div className="min-w-0">
          <h3 className="text-base font-extrabold text-white">Link Mời Trọng Tài</h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Chia sẻ một link chung cho cả giải. Trọng tài mở link, đăng ký hoặc đăng nhập bằng số điện
            thoại và mật khẩu để vào xem giải. Admin chọn trọng tài cho từng trận; chỉ trọng tài được
            phân công mới bắt đầu và nhập điểm được trận đó.
          </p>
        </div>
      </div>

      {error && (
        <div
          className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs font-semibold flex items-start gap-2"
          data-testid="referee-invite-error"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span className="break-words">{error}</span>
        </div>
      )}

      {notice && (
        <div
          className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-xs font-semibold flex items-start gap-2"
          data-testid="referee-invite-notice"
        >
          <Check className="w-4 h-4 shrink-0 mt-0.5" />
          <span className="break-words">{notice}</span>
        </div>
      )}

      {loading ? (
        <div className="flex items-center gap-2 text-xs text-slate-400 py-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span>Đang tải thông tin link mời trọng tài...</span>
        </div>
      ) : !data ? (
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-slate-200 transition cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Thử lại
        </button>
      ) : (
        <>
          {data.active && fullInviteUrl ? (
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 space-y-3">
              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block mb-1">
                  Link mời chung cho cả giải
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    readOnly
                    value={fullInviteUrl}
                    onFocus={(e) => e.currentTarget.select()}
                    data-testid="referee-invite-url"
                    className="flex-1 min-w-0 bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-emerald-300 focus:outline-none focus:border-emerald-500"
                  />
                  <button
                    type="button"
                    onClick={() => void copyLink()}
                    data-testid="referee-invite-copy"
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition cursor-pointer shrink-0"
                  >
                    {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copied ? 'Đã sao chép' : 'Sao chép link'}
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setConfirm({ type: 'rotate' });
                    setError(null);
                    setNotice(null);
                  }}
                  disabled={busy !== null}
                  data-testid="referee-invite-rotate"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-bold text-slate-200 transition cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Tạo link mới
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConfirm({ type: 'revoke' });
                    setError(null);
                    setNotice(null);
                  }}
                  disabled={busy !== null}
                  data-testid="referee-invite-revoke"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/40 text-[11px] font-bold text-rose-300 transition cursor-pointer disabled:opacity-50"
                >
                  <UserMinus className="w-3.5 h-3.5" />
                  Thu hồi link
                </button>
              </div>

              {confirm?.type === 'rotate' && (
                <div
                  className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 space-y-2.5"
                  data-testid="referee-invite-rotate-confirm-box"
                >
                  <p className="text-xs font-semibold text-amber-200">
                    Tạo link mới sẽ làm link cũ không còn dùng được. Trọng tài đã đăng ký vẫn giữ
                    quyền xem giải và các trận đã được phân công.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void runCreate()}
                      disabled={busy !== null}
                      data-testid="referee-invite-rotate-confirm"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-[11px] font-black transition cursor-pointer disabled:opacity-50"
                    >
                      {busy === 'create' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      Xác nhận tạo link mới
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirm(null)}
                      disabled={busy !== null}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-bold transition cursor-pointer disabled:opacity-50"
                    >
                      Hủy
                    </button>
                  </div>
                </div>
              )}

              {confirm?.type === 'revoke' && (
                <div
                  className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 space-y-2.5"
                  data-testid="referee-invite-revoke-confirm-box"
                >
                  <p className="text-xs font-semibold text-rose-200">
                    Thu hồi link mời của giải “{data.tournamentName}”? Người mở link này sẽ không thể
                    đăng ký hoặc đăng nhập vào giải; trọng tài đã tham gia vẫn giữ quyền.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void runRevoke()}
                      disabled={busy !== null}
                      data-testid="referee-invite-revoke-confirm"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-black transition cursor-pointer disabled:opacity-50"
                    >
                      {busy === 'revoke' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      Xác nhận thu hồi
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirm(null)}
                      disabled={busy !== null}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-bold transition cursor-pointer disabled:opacity-50"
                    >
                      Hủy
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-xs text-slate-400">
                Giải chưa có link mời trọng tài đang hoạt động. Tạo link để trọng tài tự đăng ký tham
                gia.
              </p>
              <button
                type="button"
                onClick={() => void runCreate()}
                disabled={busy !== null}
                data-testid="referee-invite-create"
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition cursor-pointer disabled:opacity-50 shrink-0"
              >
                {busy === 'create' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Link2 className="w-3.5 h-3.5" />
                )}
                {data.createdAt ? 'Tạo link mời mới' : 'Tạo link mời trọng tài'}
              </button>
            </div>
          )}

          <div className="space-y-2.5">
            <div className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-slate-300">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              <span>Trọng tài đã tham gia ({activeRefereeCount})</span>
            </div>
            {referees.length === 0 ? (
              <p className="text-xs text-slate-500">
                Chưa có trọng tài nào tham gia. Gửi link mời ở trên để trọng tài đăng ký.
              </p>
            ) : (
              <div className="space-y-2">
                {referees.map((referee) => (
                  <div
                    key={referee.id}
                    className={`rounded-xl border px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                      referee.active
                        ? 'border-slate-800 bg-slate-950/60'
                        : 'border-slate-800/70 bg-slate-950/30 opacity-70'
                    }`}
                    data-testid={`referee-row-${referee.refereeId}`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-bold text-white break-words">
                          {referee.fullName}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            referee.active
                              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                              : 'bg-slate-800 text-slate-400 border border-slate-700'
                          }`}
                        >
                          {referee.active ? 'Đang hoạt động' : 'Đã gỡ'}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5 break-words">
                        {[referee.phone, referee.email].filter(Boolean).join(' · ') || 'Chưa có thông tin liên hệ'}
                        {referee.joinedAt ? ` · Tham gia ${formatDateTimeVn(referee.joinedAt)}` : ''}
                      </div>
                    </div>
                    {referee.active && (
                      <button
                        type="button"
                        onClick={() => {
                          setConfirm({ type: 'remove', referee });
                          setError(null);
                          setNotice(null);
                        }}
                        disabled={busy !== null}
                        data-testid={`referee-remove-${referee.refereeId}`}
                        className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/40 text-[11px] font-bold text-rose-300 transition cursor-pointer disabled:opacity-50 shrink-0"
                      >
                        <UserMinus className="w-3.5 h-3.5" />
                        Gỡ khỏi giải
                      </button>
                    )}
                    {confirm?.type === 'remove' && confirm.referee.refereeId === referee.refereeId && (
                      <div
                        className="w-full rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 space-y-2"
                        data-testid={`referee-remove-confirm-box-${referee.refereeId}`}
                      >
                        <p className="text-xs font-semibold text-rose-200">
                          Gỡ trọng tài {referee.fullName} khỏi giải “{data.tournamentName}”? Trọng
                          tài này sẽ không xem được giải nữa và mọi phân công trận của họ sẽ bị hủy.
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => void runRemove(referee)}
                            disabled={busy !== null}
                            data-testid={`referee-remove-confirm-${referee.refereeId}`}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-black transition cursor-pointer disabled:opacity-50"
                          >
                            {busy === 'remove' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                            Xác nhận gỡ
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirm(null)}
                            disabled={busy !== null}
                            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-bold transition cursor-pointer disabled:opacity-50"
                          >
                            Hủy
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
