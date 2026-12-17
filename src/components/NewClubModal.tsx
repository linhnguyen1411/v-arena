import React, { useEffect, useState } from 'react';
import { useClub } from '../context/ClubContext.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { api } from '../services/api.ts';
import { trackEvent } from '../services/analytics.ts';
import { Building2, X, CheckCircle2 } from 'lucide-react';
import { ClubCreateFields } from './ClubCreateFields.tsx';
import {
  ClubCreateFormValues,
  buildClubCreatePayload,
  emptyClubCreateForm,
  validateClubCreateForm,
} from '../lib/club-form.ts';

interface NewClubModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const NewClubModal: React.FC<NewClubModalProps> = ({ isOpen, onClose }) => {
  const { clubs, refreshClubs, setActiveClub } = useClub();
  const { setClubAdminSession } = useAuth();

  const [form, setForm] = useState<ClubCreateFormValues>(() => emptyClubCreateForm());
  const [showViewPassword, setShowViewPassword] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [slugError, setSlugError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setForm(emptyClubCreateForm());
      setShowViewPassword(false);
      setErrorMsg(null);
      setSlugError(null);
      setSuccessMsg(null);
      setSubmitting(false);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleClose = () => {
    if (submitting) return;
    setForm(emptyClubCreateForm());
    setShowViewPassword(false);
    setErrorMsg(null);
    setSlugError(null);
    setSuccessMsg(null);
    onClose();
  };

  const handleChange = (next: ClubCreateFormValues) => {
    setForm(next);
    setErrorMsg(null);
    setSlugError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || successMsg) return;
    setErrorMsg(null);
    setSlugError(null);

    const validation = validateClubCreateForm(
      form,
      clubs.map((club) => club.slug)
    );
    if (validation.message) {
      setErrorMsg(validation.message);
      return;
    }
    if (validation.slugError) {
      setSlugError(validation.slugError);
      return;
    }

    const payload = buildClubCreatePayload(form);

    try {
      setSubmitting(true);
      const { club, adminToken } = await api.createClub(payload);

      setClubAdminSession(club.id, club.adminUsername || payload.adminUsername, adminToken);
      trackEvent('signup', { screen: 'new-club-modal', metadata: { flow: 'new_club' } });
      await refreshClubs();
      setActiveClub(club, true);

      setSuccessMsg(`Đã tạo CLB "${club.name}" — bạn đã được đăng nhập Admin.`);
      setTimeout(() => {
        setForm(emptyClubCreateForm());
        setSuccessMsg(null);
        onClose();
      }, 1400);
    } catch (err: any) {
      const message = err?.message || 'Không thể tạo CLB mới. Vui lòng thử lại.';
      if (/slug/i.test(message)) {
        setSlugError(message);
      } else {
        setErrorMsg(message);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-slate-900 border border-slate-800 rounded-t-3xl sm:rounded-2xl w-full max-w-lg p-5 sm:p-6 space-y-4 shadow-2xl animate-in slide-in-from-bottom sm:zoom-in-95 duration-200 max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <h3 className="text-base sm:text-lg font-extrabold text-white flex items-center gap-2">
            <Building2 className="w-5 h-5 text-emerald-400" />
            Tạo Nhanh Câu Lạc Bộ
          </h3>
          <button
            type="button"
            onClick={handleClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg transition cursor-pointer"
            title="Đóng"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {successMsg && (
          <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-xs font-semibold flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{successMsg}</span>
          </div>
        )}

        {errorMsg && (
          <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs font-semibold">
            {errorMsg}
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate autoComplete="off" className="space-y-3.5">
          <ClubCreateFields
            values={form}
            onChange={handleChange}
            slugError={slugError}
            idPrefix="new-club"
            showViewPassword={showViewPassword}
            onToggleViewPassword={() => setShowViewPassword((visible) => !visible)}
          />

          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-800">
            <button
              type="button"
              onClick={handleClose}
              className="px-4 py-2.5 rounded-xl bg-slate-800 text-slate-300 text-xs font-bold hover:bg-slate-700 cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="flex-1 sm:flex-none px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm font-black transition cursor-pointer disabled:opacity-50 shadow-lg shadow-emerald-500/20"
            >
              {submitting ? 'Đang tạo...' : 'Tạo Câu Lạc Bộ'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
