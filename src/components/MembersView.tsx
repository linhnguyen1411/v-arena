import React, { useState, useEffect } from 'react';
import { useClub } from '../context/ClubContext.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { Member } from '../types/index.ts';
import { api } from '../services/api.ts';
import { DateInputVn } from './DateInputVn.tsx';
import { 
  Users, UserPlus, Phone, Award, Edit, Check, X, 
  Search, ShieldCheck, Dumbbell, Eye, Loader2, AlertCircle, Trash2
} from 'lucide-react';

interface ToastState {
  type: 'success' | 'error';
  text: string;
}

export const MembersView: React.FC = () => {
  const { activeClub } = useClub();
  const { isAdminOfClub, getAuthTokenForClub, getAccessTokenForClub, handleClubAccessError } = useAuth();
  const accessToken = activeClub ? getAccessTokenForClub(activeClub.id) : undefined;
  const isClubAdmin = activeClub ? isAdminOfClub(activeClub.id) : false;

  const [members, setMembers] = useState<Member[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingMember, setEditingMember] = useState<Member | null>(null);
  const [deletingMember, setDeletingMember] = useState<Member | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Form State
  const [name, setName] = useState('');
  const [nickname, setNickname] = useState('');
  const [phone, setPhone] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [skillLevel, setSkillLevel] = useState<'beginner' | 'intermediate' | 'advanced' | 'pro'>('intermediate');
  const [dominantHand, setDominantHand] = useState<'left' | 'right'>('right');
  const [level, setLevel] = useState('');
  const [gender, setGender] = useState('');

  useEffect(() => {
    if (activeClub) {
      loadMembers(activeClub.id);
    }
  }, [activeClub?.id, accessToken]);

  const loadMembers = async (clubId: number) => {
    try {
      setLoading(true);
      const data = await api.getMembers(clubId, accessToken);
      setMembers(data);
    } catch (err: any) {
      console.error('Failed to load members:', err);
      handleClubAccessError(clubId, err);
      setMembers([]);
      showToast('error', err?.message || 'Không thể tải danh sách thành viên.');
    } finally {
      setLoading(false);
    }
  };

  const showToast = (type: ToastState['type'], text: string) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 4000);
  };

  const handleCreateMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeClub || saving) return;
    if (!isClubAdmin) {
      showToast('error', 'Chỉ Admin CLB mới có quyền thêm thành viên. Vui lòng đăng nhập Admin.');
      return;
    }
    if (!name.trim()) {
      setFormError('Vui lòng nhập họ và tên thành viên.');
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      await api.createMember(activeClub.id, {
        name: name.trim(),
        nickname,
        phone,
        dateOfBirth: dateOfBirth || null,
        skillLevel,
        dominantHand,
        level,
        gender,
      }, getAuthTokenForClub(activeClub.id));

      setShowAddModal(false);
      setName('');
      setNickname('');
      setPhone('');
      setDateOfBirth('');
      setLevel('');
      setGender('');
      showToast('success', 'Đã thêm thành viên mới.');
      await loadMembers(activeClub.id);
    } catch (err: any) {
      console.error('Failed to create member:', err);
      setFormError(err.message || 'Không thể thêm thành viên.');
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeClub || !editingMember || saving) return;
    if (!isClubAdmin) {
      showToast('error', 'Chỉ Admin CLB mới có quyền sửa thông tin thành viên. Vui lòng đăng nhập Admin.');
      return;
    }
    if (!editingMember.name.trim()) {
      setFormError('Vui lòng nhập họ và tên thành viên.');
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      await api.updateMember(activeClub.id, editingMember.id, {
        name: editingMember.name.trim(),
        nickname: editingMember.nickname,
        phone: editingMember.phone,
        dateOfBirth: editingMember.dateOfBirth || null,
        skillLevel: editingMember.skillLevel,
        dominantHand: editingMember.dominantHand,
        level: editingMember.level || '',
        gender: editingMember.gender || '',
        isActive: editingMember.isActive,
      }, getAuthTokenForClub(activeClub.id));

      setEditingMember(null);
      showToast('success', 'Đã cập nhật thông tin thành viên.');
      await loadMembers(activeClub.id);
    } catch (err: any) {
      console.error('Failed to update member:', err);
      setFormError(err.message || 'Không thể cập nhật thành viên.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteMember = async () => {
    if (!activeClub || !deletingMember || deleting) return;
    if (!isClubAdmin) {
      setDeleteError('Chỉ Admin CLB mới có quyền xóa thành viên.');
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.deleteMember(activeClub.id, deletingMember.id, getAuthTokenForClub(activeClub.id));
      const deletedName = deletingMember.name;
      setDeletingMember(null);
      showToast('success', `Đã xóa thành viên "${deletedName}".`);
      await loadMembers(activeClub.id);
    } catch (err: any) {
      setDeleteError(err?.message || 'Không thể xóa thành viên.');
    } finally {
      setDeleting(false);
    }
  };

  const genderLabel = (value: string) => {
    if (value === 'male') return 'Nam';
    if (value === 'female') return 'Nữ';
    if (value === 'other') return 'Khác';
    return '';
  };

  const filtered = members.filter(m => 
    m.name.toLowerCase().includes(search.toLowerCase()) ||
    (m.nickname && m.nickname.toLowerCase().includes(search.toLowerCase())) ||
    (m.phone && m.phone.includes(search))
  );

  return (
    <div className="space-y-8">
      {toast && (
        <div
          className={`fixed top-20 right-4 z-[60] max-w-xs p-3.5 rounded-xl border shadow-2xl flex items-start gap-2 text-xs font-semibold animate-in fade-in slide-in-from-top-2 ${
            toast.type === 'success'
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
              : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
          }`}
        >
          {toast.type === 'success' ? (
            <Check className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <span className="break-words">{toast.text}</span>
        </div>
      )}

      {/* Top Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-900/90 p-6 rounded-2xl border border-slate-800">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Users className="w-6 h-6 text-emerald-400" />
            <h1 className="text-2xl font-extrabold text-white">
              {isClubAdmin ? 'Quản Lý Thành Viên Câu Lạc Bộ' : 'Thành Viên Câu Lạc Bộ'}
            </h1>
            {!isClubAdmin && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-[10px] font-bold text-slate-300 uppercase tracking-wider">
                <Eye className="w-3 h-3" />
                Chỉ xem
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400">
            Danh sách vợt thủ, trình độ, liên hệ và tổng hợp chỉ số thi đấu & tiền quỹ
            {!isClubAdmin && ' — chỉ Admin CLB mới có quyền thêm hoặc sửa.'}
          </p>
        </div>

        {isClubAdmin ? (
          <button
            onClick={() => { setFormError(null); setShowAddModal(true); }}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm shadow-md shadow-emerald-600/20 transition cursor-pointer self-start sm:self-auto"
          >
            <UserPlus className="w-4 h-4" />
            + Thêm Thành Viên Mới
          </button>
        ) : (
          <span className="self-start sm:self-auto px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-[11px] font-semibold text-slate-400">
            Chế độ xem — cần đăng nhập Admin để thêm/sửa
          </span>
        )}
      </div>

      {/* Search & Stats Bar */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
          <input
            type="text"
            placeholder="Tìm theo tên, biệt danh, sđt..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full bg-slate-900 border border-slate-800 rounded-xl pl-10 pr-4 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
          />
        </div>

        <div className="flex items-center gap-3 text-xs text-slate-400">
          <span>Tổng số: <strong className="text-emerald-400">{members.length}</strong> thành viên</span>
          <span>•</span>
          <span>Đang hoạt động: <strong className="text-white">{members.filter(m => m.isActive).length}</strong></span>
        </div>
      </div>

      {/* Members Grid */}
      {loading && members.length === 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-56 rounded-2xl bg-slate-900/80 border border-slate-800 animate-pulse" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="p-8 text-center text-xs text-slate-400 bg-slate-900 rounded-2xl border border-slate-800">
          Chưa có thành viên nào{search ? ' khớp với từ khóa tìm kiếm' : ''}.
          {isClubAdmin && !search ? ' Bấm "+ Thêm Thành Viên Mới" để bắt đầu.' : ''}
        </div>
      ) : (
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {filtered.map((m) => {
          const winRate = m.totalMatches > 0 ? Math.round((m.totalWins / m.totalMatches) * 100) : 0;
          return (
            <div
              key={m.id}
              className="p-5 rounded-2xl bg-slate-900/90 border border-slate-800 hover:border-slate-700 transition space-y-4 shadow-lg group relative"
            >
              <div className="flex items-start justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-emerald-600 to-teal-700 text-white flex items-center justify-center font-black text-lg shadow-md shadow-emerald-600/20">
                    {m.name.charAt(0).toUpperCase()}
                  </div>
                  <div>
                    <h3 className="font-extrabold text-white text-base leading-tight">{m.name}</h3>
                    {m.nickname ? (
                      <span className="text-xs text-emerald-400 font-medium">"{m.nickname}"</span>
                    ) : (
                      <span className="text-xs text-slate-500">Thành viên CLB</span>
                    )}
                  </div>
                </div>

                {isClubAdmin && (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => { setFormError(null); setEditingMember(m); }}
                      className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white hover:bg-slate-700 transition cursor-pointer"
                      title="Chỉnh sửa thông tin"
                    >
                      <Edit className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => { setDeleteError(null); setDeletingMember(m); }}
                      className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-rose-400 hover:bg-rose-500/15 transition cursor-pointer"
                      title="Xóa thành viên"
                      data-testid={`member-delete-${m.id}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>

              {/* Badges */}
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="px-2.5 py-0.5 rounded-full font-bold uppercase text-[10px] bg-slate-800 text-slate-300 border border-slate-700">
                  {m.skillLevel === 'pro' ? 'Bán Chuyên' : m.skillLevel === 'advanced' ? 'Nâng Cao' : m.skillLevel === 'intermediate' ? 'Trung Bình' : 'Tập Sự'}
                </span>
                {m.level && (
                  <span className="px-2 py-0.5 rounded-full font-bold text-[10px] bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                    Hạng {m.level}
                  </span>
                )}
                {genderLabel(m.gender) && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] bg-sky-500/15 text-sky-300 border border-sky-500/30">
                    {genderLabel(m.gender)}
                  </span>
                )}
                {!m.isActive && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] bg-amber-500/15 text-amber-300 border border-amber-500/30">
                    Tạm nghỉ
                  </span>
                )}
                <span className="px-2 py-0.5 rounded-full text-[10px] bg-slate-800 text-slate-400">
                  Tay {m.dominantHand === 'left' ? 'trái' : 'phải'}
                </span>
                {m.phone && (
                  <span className="flex items-center gap-1 text-[11px] text-slate-400">
                    <Phone className="w-3 h-3 text-slate-500" />
                    {m.phone}
                  </span>
                )}
              </div>

              {/* Statistics Grid */}
              <div className="bg-slate-900 rounded-xl p-3 grid grid-cols-3 gap-2 text-center text-xs border border-slate-800">
                <div>
                  <span className="text-[10px] text-slate-400 block">Trận đấu</span>
                  <span className="font-bold text-white text-sm">{m.totalMatches}</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block">Thắng / Tỷ lệ</span>
                  <span className="font-bold text-emerald-400 text-sm">
                    {m.totalWins} <span className="text-[10px] text-slate-400">({winRate}%)</span>
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block">Nộp quỹ</span>
                  <span className="font-bold text-amber-400 text-xs font-mono">
                    {m.totalFundContributed.toLocaleString('vi-VN')}đ
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
      )}

      {/* MODAL 1: Add Member */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl">
            <h3 className="text-lg font-bold text-white flex items-center gap-2">
              <UserPlus className="w-5 h-5 text-emerald-400" />
              Thêm Vợt Thủ Mới
            </h3>

            <form onSubmit={handleCreateMember} noValidate className="space-y-4">
              <fieldset disabled={saving} className="space-y-4">
              {formError && (
                <p className="text-xs font-semibold text-rose-400 flex items-start gap-1.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{formError}</span>
                </p>
              )}
              <div>
                <label className="text-xs font-bold text-slate-400 block mb-1">Họ và Tên</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => { setName(e.target.value); setFormError(null); }}
                  placeholder="VD: Nguyễn Tuấn Anh"
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-400 block mb-1">Biệt danh / Nickname</label>
                <input
                  type="text"
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  placeholder="VD: Tuấn Smash, Anh Bỏ Nhỏ..."
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-400 block mb-1">Số điện thoại liên hệ</label>
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="Nhập số điện thoại liên hệ"
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-400 block mb-1">Ngày sinh (dd/mm/yyyy)</label>
                <DateInputVn
                  value={dateOfBirth}
                  onChange={setDateOfBirth}
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-400 block mb-1">Trình độ</label>
                  <select
                    value={skillLevel}
                    onChange={(e: any) => setSkillLevel(e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="beginner">Tập sự (Beginner)</option>
                    <option value="intermediate">Trung bình (Intermediate)</option>
                    <option value="advanced">Khá / Nâng cao (Advanced)</option>
                    <option value="pro">Bán chuyên (Pro)</option>
                  </select>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-400 block mb-1">Tay thuận</label>
                  <select
                    value={dominantHand}
                    onChange={(e: any) => setDominantHand(e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="right">Tay phải</option>
                    <option value="left">Tay trái</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-400 block mb-1">Giới tính</label>
                  <select
                    value={gender}
                    onChange={(e) => setGender(e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                    data-testid="member-create-gender"
                  >
                    <option value="">Chưa xác định</option>
                    <option value="male">Nam</option>
                    <option value="female">Nữ</option>
                    <option value="other">Khác</option>
                  </select>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-400 block mb-1">Hạng trình độ (A-D)</label>
                  <select
                    value={level}
                    onChange={(e) => setLevel(e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                    data-testid="member-create-level"
                  >
                    <option value="">Chưa xếp hạng</option>
                    <option value="A">Hạng A</option>
                    <option value="B">Hạng B</option>
                    <option value="C">Hạng C</option>
                    <option value="D">Hạng D</option>
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => { setShowAddModal(false); setFormError(null); }}
                  className="px-4 py-2 rounded-lg bg-slate-800 text-slate-300 text-xs font-bold hover:bg-slate-700 cursor-pointer disabled:opacity-50"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                >
                  {saving ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Đang lưu...
                    </>
                  ) : (
                    'Lưu Thành Viên'
                  )}
                </button>
              </div>
              </fieldset>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: Edit Member */}
      {editingMember && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl">
            <h3 className="text-lg font-bold text-white flex items-center gap-2">
              <Edit className="w-5 h-5 text-emerald-400" />
              Chỉnh Sửa Vợt Thủ
            </h3>

            <form onSubmit={handleUpdateMember} noValidate className="space-y-4">
              <fieldset disabled={saving} className="space-y-4">
              {formError && (
                <p className="text-xs font-semibold text-rose-400 flex items-start gap-1.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{formError}</span>
                </p>
              )}
              <div>
                <label className="text-xs font-bold text-slate-400 block mb-1">Họ và Tên</label>
                <input
                  type="text"
                  value={editingMember.name}
                  onChange={(e) => { setEditingMember({ ...editingMember, name: e.target.value }); setFormError(null); }}
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-400 block mb-1">Biệt danh / Nickname</label>
                <input
                  type="text"
                  value={editingMember.nickname || ''}
                  onChange={(e) => setEditingMember({ ...editingMember, nickname: e.target.value })}
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-400 block mb-1">Số điện thoại</label>
                <input
                  type="tel"
                  value={editingMember.phone || ''}
                  onChange={(e) => setEditingMember({ ...editingMember, phone: e.target.value })}
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-400 block mb-1">Ngày sinh (dd/mm/yyyy)</label>
                <DateInputVn
                  value={editingMember.dateOfBirth || ''}
                  onChange={(iso) => setEditingMember({ ...editingMember, dateOfBirth: iso || null })}
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-400 block mb-1">Trình độ</label>
                  <select
                    value={editingMember.skillLevel}
                    onChange={(e: any) => setEditingMember({ ...editingMember, skillLevel: e.target.value })}
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="beginner">Tập sự</option>
                    <option value="intermediate">Trung bình</option>
                    <option value="advanced">Khá / Nâng cao</option>
                    <option value="pro">Bán chuyên</option>
                  </select>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-400 block mb-1">Trạng thái</label>
                  <select
                    value={editingMember.isActive ? '1' : '0'}
                    onChange={(e) => setEditingMember({ ...editingMember, isActive: e.target.value === '1' })}
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="1">Đang sinh hoạt</option>
                    <option value="0">Tạm nghỉ</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-400 block mb-1">Giới tính</label>
                  <select
                    value={editingMember.gender || ''}
                    onChange={(e) => setEditingMember({ ...editingMember, gender: e.target.value })}
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                    data-testid="member-edit-gender"
                  >
                    <option value="">Chưa xác định</option>
                    <option value="male">Nam</option>
                    <option value="female">Nữ</option>
                    <option value="other">Khác</option>
                  </select>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-400 block mb-1">Hạng trình độ (A-D)</label>
                  <select
                    value={editingMember.level || ''}
                    onChange={(e) => setEditingMember({ ...editingMember, level: e.target.value })}
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                    data-testid="member-edit-level"
                  >
                    <option value="">Chưa xếp hạng</option>
                    <option value="A">Hạng A</option>
                    <option value="B">Hạng B</option>
                    <option value="C">Hạng C</option>
                    <option value="D">Hạng D</option>
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => { setEditingMember(null); setFormError(null); }}
                  className="px-4 py-2 rounded-lg bg-slate-800 text-slate-300 text-xs font-bold hover:bg-slate-700 cursor-pointer disabled:opacity-50"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                >
                  {saving ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Đang lưu...
                    </>
                  ) : (
                    'Cập Nhật'
                  )}
                </button>
              </div>
              </fieldset>
            </form>
          </div>
        </div>
      )}
      {/* MODAL 3: Delete Member Confirm */}
      {deletingMember && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl">
            <h3 className="text-lg font-bold text-white flex items-center gap-2">
              <Trash2 className="w-5 h-5 text-rose-400" />
              Xóa Thành Viên
            </h3>
            {deleteError && (
              <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs font-semibold flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{deleteError}</span>
              </div>
            )}
            <p className="text-sm text-slate-300">
              Bạn có chắc muốn xóa thành viên <strong className="text-white">{deletingMember.name}</strong>?
            </p>
            <p className="text-xs text-slate-400">
              Chỉ xóa được thành viên chưa tham gia trận đấu, giải đấu hoặc giao dịch quỹ nào.
              Nếu thành viên đã có lịch sử, hãy chuyển sang trạng thái "Tạm nghỉ" để giữ dữ liệu.
            </p>
            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => { setDeletingMember(null); setDeleteError(null); }}
                disabled={deleting}
                className="px-4 py-2 rounded-lg bg-slate-800 text-slate-300 text-xs font-bold hover:bg-slate-700 cursor-pointer disabled:opacity-50"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleDeleteMember}
                disabled={deleting}
                className="px-5 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold transition cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                data-testid="member-delete-confirm"
              >
                {deleting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Đang xóa...
                  </>
                ) : (
                  'Xóa Thành Viên'
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
