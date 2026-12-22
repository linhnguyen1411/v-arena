import React, { useState, useEffect } from 'react';
import confetti from 'canvas-confetti';
import { useClub } from '../context/ClubContext.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { Member } from '../types/index.ts';
import { api } from '../services/api.ts';
import { 
  Crown, Trophy, Sparkles,
  Coins, HeartHandshake, Loader2
} from 'lucide-react';

export const LeaderboardView: React.FC = () => {
  const { activeClub } = useClub();
  const { getAccessTokenForClub, handleClubAccessError } = useAuth();
  const accessToken = activeClub ? getAccessTokenForClub(activeClub.id) : undefined;
  const [members, setMembers] = useState<Member[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState<'winrate' | 'fund_losses'>('winrate');

  useEffect(() => {
    if (activeClub) {
      loadMembers(activeClub.id);
    }
  }, [activeClub?.id, accessToken]);

  const loadMembers = async (clubId: number) => {
    try {
      setLoading(true);
      setLoadError(null);
      const data = await api.getMembers(clubId, accessToken);
      setMembers(data);
    } catch (err: any) {
      console.error('Failed to load leaderboard:', err);
      handleClubAccessError(clubId, err);
      setLoadError(err?.message || 'Không thể tải bảng vinh danh.');
    } finally {
      setLoading(false);
    }
  };

  const getWinRate = (m: Member) => {
    if (m.totalMatches === 0) return 0;
    return Math.round((m.totalWins / m.totalMatches) * 100);
  };

  const getLossRate = (m: Member) => {
    if (m.totalMatches === 0) return 0;
    return Math.round((m.totalLosses / m.totalMatches) * 100);
  };

  // PHẦN 1: Top Tỉ Lệ Thắng Cao Nhất
  const winRateMembers = [...members]
    .filter(m => m.totalMatches > 0)
    .sort((a, b) => {
      const wrDiff = getWinRate(b) - getWinRate(a);
      if (wrDiff !== 0) return wrDiff;
      return b.totalWins - a.totalWins;
    });

  // PHẦN 2: Top Đóng Góp Quỹ Nhiều Nhất (Tỉ Lệ Thua Cao Nhất)
  const fundLossesMembers = [...members]
    .filter(m => m.totalMatches > 0 || m.totalFundContributed > 0)
    .sort((a, b) => {
      // Ưu tiên số tiền quỹ đóng nhiều nhất, sau đó đến tỷ lệ thua
      const fundDiff = b.totalFundContributed - a.totalFundContributed;
      if (fundDiff !== 0) return fundDiff;
      return getLossRate(b) - getLossRate(a);
    });

  const triggerHonoring = () => {
    confetti({
      particleCount: 120,
      spread: 90,
      origin: { y: 0.6 },
      colors: activeSection === 'winrate' ? ['#10b981', '#f59e0b', '#38bdf8'] : ['#f59e0b', '#ec4899', '#a855f7'],
    });
  };

  return (
    <div className="space-y-5 pb-16 md:pb-6">
      {/* Top Banner */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl sm:rounded-3xl p-4 sm:p-6 shadow-xl">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-300 text-[11px] font-bold border border-amber-500/30 mb-1.5">
              <Crown className="w-3.5 h-3.5 text-amber-400" />
              Bảng Vàng Danh Dự CLB
            </div>
            <h1 className="text-xl sm:text-2xl font-black text-white">
              Vinh Danh Cầu Thủ & Nhà Tài Trợ
            </h1>
            <p className="text-xs text-slate-400 mt-0.5">
              Tách biệt 2 danh hiệu: Quán quân phong độ & Nhà tài trợ quỹ hội nhiệt huyết nhất!
            </p>
            <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">
              Phạm vi tính: các trận đã có kết quả tại tab Ghi Trận và các đội giải đấu có gắn thành viên CLB.
              VĐV khách ngoài CLB hoặc đội chỉ nhập tên khách không được tính vào thống kê cá nhân.
            </p>
          </div>

          <button
            onClick={triggerHonoring}
            className="self-start sm:self-auto flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-yellow-500 text-slate-950 font-black text-xs shadow-md shadow-amber-500/20 active:scale-95 transition cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 fill-slate-950" />
            Tung Hoa Chúc Mừng 🎉
          </button>
        </div>

        {/* 2 Tabs To Bấm Nhanh Trên Mobile */}
        <div className="grid grid-cols-2 gap-2 mt-4 pt-3 border-t border-slate-800">
          <button
            type="button"
            onClick={() => setActiveSection('winrate')}
            className={`py-3 px-3 rounded-xl font-extrabold text-xs sm:text-sm border transition flex flex-col sm:flex-row items-center justify-center gap-1.5 cursor-pointer ${
              activeSection === 'winrate'
                ? 'bg-emerald-500 text-slate-950 border-emerald-400 shadow-lg shadow-emerald-500/20'
                : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-white'
            }`}
          >
            <Trophy className="w-4 h-4 shrink-0" />
            <span>1. TỈ LỆ THẮNG CAO NHẤT</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSection('fund_losses')}
            className={`py-3 px-3 rounded-xl font-extrabold text-xs sm:text-sm border transition flex flex-col sm:flex-row items-center justify-center gap-1.5 cursor-pointer ${
              activeSection === 'fund_losses'
                ? 'bg-amber-500 text-slate-950 border-amber-400 shadow-lg shadow-amber-500/20'
                : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-white'
            }`}
          >
            <Coins className="w-4 h-4 shrink-0" />
            <span>2. TOP ĐÓNG QUỸ (BỊ PHẠT KHI THUA)</span>
          </button>
        </div>
        <p className="text-[11px] text-slate-500 mt-2">
          Mục 2 xếp hạng theo <strong className="text-slate-400">tổng tiền đã nộp quỹ</strong> (chủ yếu từ tiền phạt khi thua trận), kèm tỉ lệ thua để tham khảo.
        </p>
      </div>

      {loading && members.length === 0 ? (
        <div className="space-y-4" aria-busy="true" aria-label="Đang tải bảng vinh danh">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-xl">
            <div className="p-3.5 border-b border-slate-800 flex items-center gap-2 text-xs font-bold text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
              Đang tải bảng vinh danh...
            </div>
            <div className="divide-y divide-slate-800/80">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="p-3 sm:p-3.5 flex items-center justify-between gap-3 animate-pulse">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-6 h-6 rounded-full bg-slate-800 shrink-0" />
                    <div className="space-y-1.5">
                      <div className="h-3 w-28 sm:w-36 bg-slate-800 rounded" />
                      <div className="h-2.5 w-20 bg-slate-800/70 rounded" />
                    </div>
                  </div>
                  <div className="h-3 w-12 bg-slate-800 rounded shrink-0" />
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : loadError ? (
        <div className="bg-rose-500/10 border border-rose-500/30 rounded-2xl p-6 text-center text-xs font-semibold text-rose-300">
          {loadError}
        </div>
      ) : members.length === 0 ? (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-8 text-center space-y-1.5">
          <Trophy className="w-8 h-8 text-slate-600 mx-auto" />
          <p className="text-sm font-bold text-slate-300">Chưa có dữ liệu vinh danh</p>
          <p className="text-xs text-slate-500">Thêm thành viên và ghi trận đấu để bảng vinh danh bắt đầu cập nhật.</p>
        </div>
      ) : (
      <>
      {/* ========================================================================= */}
      {/* PHẦN 1: VINH DANH TỈ LỆ THẮNG CAO NHẤT (VUA SÂN ĐẤU) */}
      {/* ========================================================================= */}
      {activeSection === 'winrate' && (
        <div className="space-y-4 animate-in fade-in duration-200">
          
          {/* Top 3 Bục Vinh Danh Win Rate */}
          {winRateMembers.length >= 3 && (
            <div className="grid grid-cols-3 gap-2 sm:gap-4 items-end pt-2">
              
              {/* Á Quân Hạng 2 */}
              <div className="bg-slate-900 border border-slate-700/70 rounded-2xl p-3 text-center space-y-1.5 shadow-lg">
                <div className="w-8 h-8 rounded-full bg-slate-400/20 text-slate-200 border border-slate-400 flex items-center justify-center font-black text-xs mx-auto">
                  2
                </div>
                <div className="text-[11px] font-extrabold text-slate-300 truncate">
                  {winRateMembers[1].name}
                </div>
                <div className="font-mono text-base sm:text-lg font-black text-cyan-400">
                  {getWinRate(winRateMembers[1])}%
                </div>
                <span className="text-[10px] text-slate-400 block">
                  {winRateMembers[1].totalWins}/{winRateMembers[1].totalMatches} trận
                </span>
              </div>

              {/* Vô Địch Hạng 1 (Nhô cao hơn) */}
              <div className="bg-gradient-to-b from-emerald-950/60 to-slate-900 border-2 border-emerald-400 rounded-2xl p-3.5 text-center space-y-1.5 shadow-xl shadow-emerald-500/10 -translate-y-2">
                <div className="inline-block bg-emerald-400 text-slate-950 text-[9px] font-black px-2 py-0.2 rounded-full uppercase mb-0.5">
                  👑 VÔ ĐỊCH
                </div>
                <div className="w-10 h-10 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-400 flex items-center justify-center text-lg mx-auto">
                  🥇
                </div>
                <div className="text-xs sm:text-sm font-black text-emerald-300 truncate">
                  {winRateMembers[0].name}
                </div>
                <div className="font-mono text-xl sm:text-2xl font-black text-emerald-400">
                  {getWinRate(winRateMembers[0])}%
                </div>
                <span className="text-[10px] text-emerald-300/80 font-bold block">
                  Thắng {winRateMembers[0].totalWins}/{winRateMembers[0].totalMatches} trận
                </span>
              </div>

              {/* Hạng 3 */}
              <div className="bg-slate-900 border border-amber-800/60 rounded-2xl p-3 text-center space-y-1.5 shadow-lg">
                <div className="w-8 h-8 rounded-full bg-amber-700/20 text-amber-500 border border-amber-600 flex items-center justify-center font-black text-xs mx-auto">
                  3
                </div>
                <div className="text-[11px] font-extrabold text-slate-300 truncate">
                  {winRateMembers[2].name}
                </div>
                <div className="font-mono text-base sm:text-lg font-black text-amber-400">
                  {getWinRate(winRateMembers[2])}%
                </div>
                <span className="text-[10px] text-slate-400 block">
                  {winRateMembers[2].totalWins}/{winRateMembers[2].totalMatches} trận
                </span>
              </div>
            </div>
          )}

          {/* Bảng Chi Tiết Tỉ Lệ Thắng */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-xl">
            <div className="p-3.5 bg-slate-900 border-b border-slate-800 flex items-center justify-between">
              <span className="text-xs font-black uppercase text-emerald-400 flex items-center gap-1.5">
                <Trophy className="w-4 h-4" />
                Bảng Xếp Hạng Tỉ Lệ Thắng
              </span>
              <span className="text-[11px] text-slate-400">{winRateMembers.length} cầu thủ</span>
            </div>

            {winRateMembers.length === 0 ? (
              <div className="p-6 text-center space-y-1.5">
                <p className="text-sm font-bold text-slate-300">Chưa có cầu thủ nào được tính trận thắng/thua</p>
                <p className="text-xs text-slate-500 leading-relaxed">
                  {members.length} thành viên CLB hiện có 0 trận được tính. Bảng chỉ tổng hợp kết quả từ tab Ghi Trận
                  và các đội giải đấu có gắn thành viên CLB; đội chỉ nhập VĐV khách ngoài CLB sẽ không xuất hiện ở đây.
                </p>
              </div>
            ) : (
            <div className="divide-y divide-slate-800/80">
              {winRateMembers.map((m, idx) => {
                const wr = getWinRate(m);
                return (
                  <div key={m.id} className="p-3 sm:p-3.5 flex items-center justify-between hover:bg-slate-800/40 transition gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className={`w-6 h-6 rounded-full flex items-center justify-center font-black text-xs shrink-0 ${
                        idx === 0 ? 'bg-emerald-500 text-slate-950' :
                        idx === 1 ? 'bg-slate-300 text-slate-950' :
                        idx === 2 ? 'bg-amber-700 text-white' : 'bg-slate-800 text-slate-400'
                      }`}>
                        {idx + 1}
                      </span>
                      <div className="min-w-0">
                        <div className="font-bold text-xs sm:text-sm text-slate-100 truncate">
                          {m.name}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {m.nickname ? `"${m.nickname}" • ` : ''}Thắng {m.totalWins} / {m.totalMatches} trận
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="font-mono font-black text-sm sm:text-base text-emerald-400">
                        {wr}%
                      </div>
                      <div className="w-16 h-1.5 bg-slate-800 rounded-full overflow-hidden mt-0.5">
                        <div className="h-full bg-emerald-400" style={{ width: `${wr}%` }}></div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
            )}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* PHẦN 2: VINH DANH TOP ĐÓNG QUỸ NHIỀU NHẤT (TỈ LỆ THUA CAO NHẤT) */}
      {/* ========================================================================= */}
      {activeSection === 'fund_losses' && (
        <div className="space-y-4 animate-in fade-in duration-200">
          
          {/* Top 3 Bục Vinh Danh Đóng Quỹ / Thua Trận */}
          {fundLossesMembers.length >= 3 && (
            <div className="grid grid-cols-3 gap-2 sm:gap-4 items-end pt-2">
              
              {/* Hạng 2 Đóng Quỹ */}
              <div className="bg-slate-900 border border-slate-700/70 rounded-2xl p-3 text-center space-y-1.5 shadow-lg">
                <div className="w-8 h-8 rounded-full bg-slate-400/20 text-slate-200 border border-slate-400 flex items-center justify-center font-black text-xs mx-auto">
                  2
                </div>
                <div className="text-[11px] font-extrabold text-slate-300 truncate">
                  {fundLossesMembers[1].name}
                </div>
                <div className="font-mono text-sm sm:text-base font-black text-amber-400">
                  {fundLossesMembers[1].totalFundContributed.toLocaleString('vi-VN')}đ
                </div>
                <span className="text-[10px] text-slate-400 block">
                  Thua {fundLossesMembers[1].totalLosses} trận ({getLossRate(fundLossesMembers[1])}%)
                </span>
              </div>

              {/* Quán Quân Đóng Quỹ (Nhà Tài Trợ Kim Cương) */}
              <div className="bg-gradient-to-b from-amber-950/60 to-slate-900 border-2 border-amber-400 rounded-2xl p-3.5 text-center space-y-1.5 shadow-xl shadow-amber-500/10 -translate-y-2">
                <div className="inline-block bg-amber-400 text-slate-950 text-[9px] font-black px-2 py-0.2 rounded-full uppercase mb-0.5">
                  💎 NHÀ TÀI TRỢ KIM CƯƠNG
                </div>
                <div className="w-10 h-10 rounded-full bg-amber-500/20 text-amber-400 border border-amber-400 flex items-center justify-center text-lg mx-auto">
                  🏆
                </div>
                <div className="text-xs sm:text-sm font-black text-amber-300 truncate">
                  {fundLossesMembers[0].name}
                </div>
                <div className="font-mono text-base sm:text-xl font-black text-amber-400">
                  {fundLossesMembers[0].totalFundContributed.toLocaleString('vi-VN')}đ
                </div>
                <span className="text-[10px] text-amber-300/80 font-bold block">
                  Thua {fundLossesMembers[0].totalLosses} trận ({getLossRate(fundLossesMembers[0])}%)
                </span>
              </div>

              {/* Hạng 3 Đóng Quỹ */}
              <div className="bg-slate-900 border border-amber-800/60 rounded-2xl p-3 text-center space-y-1.5 shadow-lg">
                <div className="w-8 h-8 rounded-full bg-amber-700/20 text-amber-500 border border-amber-600 flex items-center justify-center font-black text-xs mx-auto">
                  3
                </div>
                <div className="text-[11px] font-extrabold text-slate-300 truncate">
                  {fundLossesMembers[2].name}
                </div>
                <div className="font-mono text-sm sm:text-base font-black text-amber-400">
                  {fundLossesMembers[2].totalFundContributed.toLocaleString('vi-VN')}đ
                </div>
                <span className="text-[10px] text-slate-400 block">
                  Thua {fundLossesMembers[2].totalLosses} trận ({getLossRate(fundLossesMembers[2])}%)
                </span>
              </div>
            </div>
          )}

          {/* Bảng Chi Tiết Top Đóng Quỹ & Tỉ Lệ Thua */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-xl">
            <div className="p-3.5 bg-slate-900 border-b border-slate-800 flex items-center justify-between">
              <span className="text-xs font-black uppercase text-amber-400 flex items-center gap-1.5">
                <HeartHandshake className="w-4 h-4" />
                Bảng Vinh Danh Đóng Góp Quỹ Hội & Tỉ Lệ Thua
              </span>
              <span className="text-[11px] text-slate-400">{fundLossesMembers.length} thành viên</span>
            </div>

            {fundLossesMembers.length === 0 ? (
              <div className="p-6 text-center space-y-1.5">
                <p className="text-sm font-bold text-slate-300">Chưa có thành viên nào đóng góp quỹ hoặc thi đấu</p>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Bảng chỉ tổng hợp các trận đã có kết quả tại tab Ghi Trận, các đội giải đấu có gắn thành viên CLB
                  và các khoản đóng quỹ của thành viên CLB.
                </p>
              </div>
            ) : (
            <div className="divide-y divide-slate-800/80">
              {fundLossesMembers.map((m, idx) => {
                const lossRate = getLossRate(m);
                return (
                  <div key={m.id} className="p-3 sm:p-3.5 flex items-center justify-between hover:bg-slate-800/40 transition gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className={`w-6 h-6 rounded-full flex items-center justify-center font-black text-xs shrink-0 ${
                        idx === 0 ? 'bg-amber-500 text-slate-950' :
                        idx === 1 ? 'bg-slate-300 text-slate-950' :
                        idx === 2 ? 'bg-amber-700 text-white' : 'bg-slate-800 text-slate-400'
                      }`}>
                        {idx + 1}
                      </span>
                      <div className="min-w-0">
                        <div className="font-bold text-xs sm:text-sm text-slate-100 truncate">
                          {m.name}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {m.nickname ? `"${m.nickname}" • ` : ''}Thua {m.totalLosses}/{m.totalMatches} trận (Tỉ lệ thua: <strong className="text-rose-400">{lossRate}%</strong>)
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="font-mono font-black text-xs sm:text-sm text-amber-400">
                        {m.totalFundContributed.toLocaleString('vi-VN')} đ
                      </div>
                      <span className="text-[10px] text-slate-500 block">Đã nộp vào quỹ</span>
                    </div>
                  </div>
                );
              })}
            </div>
            )}
          </div>
        </div>
      )}
      </>
      )}
    </div>
  );
};
