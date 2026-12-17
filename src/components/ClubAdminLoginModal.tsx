import React, { useEffect, useState } from 'react';
import { useClub } from '../context/ClubContext.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { api } from '../services/api.ts';
import { Lock, User, X, ShieldCheck } from 'lucide-react';

interface ClubAdminLoginModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const ClubAdminLoginModal: React.FC<ClubAdminLoginModalProps> = ({ isOpen, onClose }) => {
  const { activeClub } = useClub();
  const { setClubAdminSession } = useAuth();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setUsername('');
      setPassword('');
      setErrorMsg(null);
      setSubmitting(false);
    }
  }, [isOpen, activeClub?.id]);

  if (!isOpen || !activeClub) return null;

  const handleClose = () => {
    setUsername('');
    setPassword('');
    setErrorMsg(null);
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!username.trim() || !password) {
      setErrorMsg('Vui lòng nhập ID đăng nhập và mật khẩu Admin.');
      return;
    }
    if (submitting) return;
    try {
      setSubmitting(true);
      const { club, adminToken } = await api.loginClubAdmin(activeClub.id, username.trim(), password);
      setClubAdminSession(club.id, club.adminUsername || username.trim(), adminToken);
      setUsername('');
      setPassword('');
      onClose();
    } catch (err: any) {
      setErrorMsg(err.message || 'ID đăng nhập hoặc mật khẩu không đúng');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-slate-900 border border-slate-800 rounded-t-3xl sm:rounded-2xl w-full max-w-sm p-5 sm:p-6 space-y-4 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <h3 className="text-base font-extrabold text-white flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-emerald-400" />
            Đăng Nhập Admin CLB
          </h3>
          <button
            type="button"
            onClick={handleClose}
            className="p-1 text-slate-400 hover:text-white rounded-lg cursor-pointer"
            aria-label="Đóng"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="text-xs text-slate-400">
          Đăng nhập quyền quản trị cho <strong className="text-emerald-400">{activeClub.name}</strong> để mở khóa quyền xóa trận đấu, xóa quỹ và sửa cài đặt.
        </div>

        {errorMsg && (
          <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs font-semibold">
            {errorMsg}
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate autoComplete="off" className="space-y-3.5">
          <div>
            <label className="text-xs font-bold text-slate-300 flex items-center gap-1 mb-1">
              <User className="w-3.5 h-3.5 text-slate-400" />
              ID Đăng Nhập
            </label>
            <input
              type="text"
              autoComplete="off"
              name="varena-admin-club-id"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Nhập ID quản trị"
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label className="text-xs font-bold text-slate-300 flex items-center gap-1 mb-1">
              <Lock className="w-3.5 h-3.5 text-slate-400" />
              Mật Khẩu
            </label>
            <input
              type="password"
              autoComplete="new-password"
              name="varena-admin-club-pass"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Nhập mật khẩu"
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={handleClose}
              className="px-4 py-2.5 rounded-xl bg-slate-800 text-slate-300 text-xs font-bold hover:bg-slate-700 cursor-pointer"
            >
              Đóng
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="flex-1 sm:flex-none px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black transition cursor-pointer disabled:opacity-50"
            >
              {submitting ? 'Đang kiểm tra...' : 'Đăng Nhập Admin'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
