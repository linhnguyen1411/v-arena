import React, { useState, useEffect } from 'react';
import { useClub } from '../context/ClubContext.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { Member } from '../types/index.ts';
import { api } from '../services/api.ts';
import { 
  Users, UserPlus, Phone, Award, Edit, Check, X, 
  Search, ShieldCheck, Dumbbell, Eye
} from 'lucide-react';

export const MembersView: React.FC = () => {
  const { activeClub } = useClub();
  const { isAdminOfClub, getAuthTokenForClub } = useAuth();
  const isClubAdmin = activeClub ? isAdminOfClub(activeClub.id) : false;

  const [members, setMembers] = useState<Member[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingMember, setEditingMember] = useState<Member | null>(null);

  // Form State
  const [name, setName] = useState('');
  const [nickname, setNickname] = useState('');
  const [phone, setPhone] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [skillLevel, setSkillLevel] = useState<'beginner' | 'intermediate' | 'advanced' | 'pro'>('intermediate');
  const [dominantHand, setDominantHand] = useState<'left' | 'right'>('right');

  useEffect(() => {
    if (activeClub) {
      loadMembers(activeClub.id);
    }
  }, [activeClub]);

  const loadMembers = async (clubId: number) => {
    try {
      setLoading(true);
      const data = await api.getMembers(clubId);
      setMembers(data);
    } catch (err) {
      console.error('Failed to load members:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleCreateMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeClub) return;
    if (!isClubAdmin) {
      alert('Chỉ Admin CLB mới có quyền thêm thành viên. Vui lòng đăng nhập Admin!');
      return;
    }

    try {
      await api.createMember(activeClub.id, {
        name,
        nickname,
        phone,
        dateOfBirth: dateOfBirth || null,
        skillLevel,
        dominantHand,
      }, getAuthTokenForClub(activeClub.id));

      setShowAddModal(false);
      setName('');
      setNickname('');
      setPhone('');
      setDateOfBirth('');
      await loadMembers(activeClub.id);
    } catch (err: any) {
      console.error('Failed to create member:', err);
      alert(err.message || 'Không thể thêm thành viên');
    }
  };

  const handleUpdateMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeClub || !editingMember) return;
    if (!isClubAdmin) {
      alert('Chỉ Admin CLB mới có quyền sửa thông tin thành viên. Vui lòng đăng nhập Admin!');
      return;
    }

    try {
      await api.updateMember(activeClub.id, editingMember.id, {
        name: editingMember.name,
        nickname: editingMember.nickname,
        phone: editingMember.phone,
        dateOfBirth: editingMember.dateOfBirth || null,
        skillLevel: editingMember.skillLevel,
        dominantHand: editingMember.dominantHand,
        isActive: editingMember.isActive,
      }, getAuthTokenForClub(activeClub.id));

      setEditingMember(null);
      await loadMembers(activeClub.id);
    } catch (err: any) {
      console.error('Failed to update member:', err);
      alert(err.message || 'Không thể cập nhật thành viên');
    }
  };

  const filtered = members.filter(m => 
    m.name.toLowerCase().includes(search.toLowerCase()) ||
    (m.nickname && m.nickname.toLowerCase().includes(search.toLowerCase())) ||
    (m.phone && m.phone.includes(search))
  );

  return (
    <div className="space-y-8">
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
            onClick={() => setShowAddModal(true)}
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
                  <button
                    type="button"
                    onClick={() => setEditingMember(m)}
                    className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white hover:bg-slate-700 transition cursor-pointer shrink-0"
                    title="Chỉnh sửa thông tin"
                  >
                    <Edit className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Badges */}
              <div className="flex items-center gap-2 text-xs">
                <span className="px-2.5 py-0.5 rounded-full font-bold uppercase text-[10px] bg-slate-800 text-slate-300 border border-slate-700">
                  {m.skillLevel === 'pro' ? 'Bán Chuyên' : m.skillLevel === 'advanced' ? 'Nâng Cao' : m.skillLevel === 'intermediate' ? 'Trung Bình' : 'Tập Sự'}
                </span>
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

      {/* MODAL 1: Add Member */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl">
            <h3 className="text-lg font-bold text-white flex items-center gap-2">
              <UserPlus className="w-5 h-5 text-emerald-400" />
              Thêm Vợt Thủ Mới
            </h3>

            <form onSubmit={handleCreateMember} className="space-y-4">
              <div>
                <label className="text-xs font-bold text-slate-400 block mb-1">Họ và Tên</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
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
                  placeholder="0901234567"
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-400 block mb-1">Ngày sinh</label>
                <input
                  type="date"
                  value={dateOfBirth}
                  onChange={(e) => setDateOfBirth(e.target.value)}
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
                    <option value="right">Tay Phải</option>
                    <option value="left">Tay Trái</option>
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 rounded-lg bg-slate-800 text-slate-300 text-xs font-bold hover:bg-slate-700 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition cursor-pointer"
                >
                  Lưu Thành Viên
                </button>
              </div>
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

            <form onSubmit={handleUpdateMember} className="space-y-4">
              <div>
                <label className="text-xs font-bold text-slate-400 block mb-1">Họ và Tên</label>
                <input
                  type="text"
                  required
                  value={editingMember.name}
                  onChange={(e) => setEditingMember({ ...editingMember, name: e.target.value })}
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
                <label className="text-xs font-bold text-slate-400 block mb-1">Ngày sinh</label>
                <input
                  type="date"
                  value={editingMember.dateOfBirth || ''}
                  onChange={(e) => setEditingMember({ ...editingMember, dateOfBirth: e.target.value || null })}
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

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingMember(null)}
                  className="px-4 py-2 rounded-lg bg-slate-800 text-slate-300 text-xs font-bold hover:bg-slate-700 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition cursor-pointer"
                >
                  Cập Nhật
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
