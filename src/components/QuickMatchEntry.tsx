import React, { useState, useEffect, useRef } from 'react';
import confetti from 'canvas-confetti';
import { useClub } from '../context/ClubContext.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { Member, Match, LiveSnapshot } from '../types/index.ts';
import { api, getAuthHeaders } from '../services/api.ts';
import { useLiveStream } from '../hooks/useLiveStream.ts';
import { 
  Zap, Trophy, CheckCircle2, Trash2, Flame, 
  Search, X, User, RefreshCw, Lock, AlertCircle, Radio, ExternalLink
} from 'lucide-react';

interface PlayerSlotProps {
  label: string;
  selectedMember: Member | null;
  customName: string;
  onSelect: (m: Member) => void;
  onCustomChange: (val: string) => void;
  onClear: () => void;
  members: Member[];
  placeholder?: string;
  accentColor?: 'emerald' | 'cyan';
}

const PlayerSearchInput: React.FC<PlayerSlotProps> = ({
  label,
  selectedMember,
  customName,
  onSelect,
  onCustomChange,
  onClear,
  members,
  placeholder = 'Gõ tìm hoặc chọn VĐV...',
  accentColor = 'emerald',
}) => {
  const [query, setQuery] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const filteredMembers = query.trim()
    ? members.filter(m => 
        m.name.toLowerCase().includes(query.toLowerCase()) || 
        (m.nickname && m.nickname.toLowerCase().includes(query.toLowerCase()))
      )
    : members;

  const handleSelectMember = (m: Member) => {
    onSelect(m);
    setQuery('');
    setIsOpen(false);
  };

  const handleUseCustom = () => {
    if (query.trim()) {
      onCustomChange(query.trim());
      setIsOpen(false);
    }
  };

  const handleClear = () => {
    setQuery('');
    onClear();
    setIsOpen(false);
    setTimeout(() => inputRef.current?.focus(), 50);
  };

  const isSelected = !!selectedMember || !!customName.trim();
  const displayName = selectedMember
    ? (selectedMember.nickname ? `${selectedMember.name} (${selectedMember.nickname})` : selectedMember.name)
    : customName.trim();

  return (
    <div className="relative w-full" ref={containerRef}>
      <div className="flex items-center justify-between mb-1">
        <label className="text-[11px] font-bold text-slate-400">
          {label}
        </label>
        {isSelected && (
          <button
            type="button"
            onClick={handleClear}
            className="text-[10px] text-slate-400 hover:text-rose-400 font-semibold flex items-center gap-0.5 cursor-pointer"
          >
            <X className="w-3 h-3" />
            <span>Đổi VĐV</span>
          </button>
        )}
      </div>

      {isSelected ? (
        <div 
          onClick={handleClear}
          className={`flex items-center justify-between p-2.5 rounded-xl border transition cursor-pointer ${
            accentColor === 'emerald'
              ? 'bg-emerald-950/40 border-emerald-500/60 text-white shadow-sm'
              : 'bg-cyan-950/40 border-cyan-500/60 text-white shadow-sm'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <div className={`w-7 h-7 rounded-lg flex items-center justify-center font-black text-xs shrink-0 ${
              accentColor === 'emerald' ? 'bg-emerald-500/20 text-emerald-400' : 'bg-cyan-500/20 text-cyan-400'
            }`}>
              {displayName.charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0">
              <span className="font-extrabold text-xs sm:text-sm text-slate-100 truncate block">
                {displayName}
              </span>
              {selectedMember && (
                <span className="text-[10px] text-slate-400 block">
                  Thắng {selectedMember.totalWins} / {selectedMember.totalMatches} trận
                </span>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleClear();
            }}
            className="p-1 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-slate-800 transition shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ) : (
        <div className="relative">
          <input
            ref={inputRef}
            type="text"
            value={query}
            onFocus={() => setIsOpen(true)}
            onChange={(e) => {
              setQuery(e.target.value);
              setIsOpen(true);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                if (filteredMembers.length > 0) {
                  handleSelectMember(filteredMembers[0]);
                } else if (query.trim()) {
                  handleUseCustom();
                }
              }
            }}
            placeholder={placeholder}
            className="w-full bg-slate-900 border border-slate-700/80 rounded-xl px-3 py-2.5 text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500 pr-8 shadow-inner"
          />

          {query ? (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="absolute right-2.5 top-2.5 text-slate-400 hover:text-white p-0.5 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          ) : (
            <Search className="w-3.5 h-3.5 text-slate-500 absolute right-2.5 top-3 pointer-events-none" />
          )}

          {isOpen && (
            <div className="absolute left-0 right-0 mt-1 bg-slate-900 border border-slate-700 rounded-xl shadow-2xl z-50 max-h-56 overflow-y-auto divide-y divide-slate-800">
              {query.trim() && (
                <button
                  type="button"
                  onClick={handleUseCustom}
                  className="w-full text-left px-3 py-2 text-xs bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20 font-bold flex items-center gap-2 cursor-pointer transition"
                >
                  <User className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span className="truncate">Chọn tên khách: <strong>"{query.trim()}"</strong></span>
                </button>
              )}

              {filteredMembers.length > 0 ? (
                filteredMembers.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => handleSelectMember(m)}
                    className="w-full text-left px-3 py-2.5 text-xs hover:bg-slate-800 active:bg-slate-700 transition flex items-center justify-between gap-2 cursor-pointer bg-slate-900"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="w-6 h-6 rounded-full bg-emerald-500/20 text-emerald-400 font-bold text-[10px] flex items-center justify-center shrink-0">
                        {m.name.charAt(0).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <span className="font-bold text-slate-100 block truncate">{m.name}</span>
                        {m.nickname && <span className="text-[10px] text-emerald-400 block truncate">"{m.nickname}"</span>}
                      </div>
                    </div>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 font-mono shrink-0">
                      T{m.totalWins}-B{m.totalLosses}
                    </span>
                  </button>
                ))
              ) : (
                <div className="p-3 text-center text-xs text-slate-400 bg-slate-900">
                  Không tìm thấy VĐV nào khớp với "{query}". Bấm "Chọn tên khách" ở trên để sử dụng!
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

function parseSingleScore(detailScore: string): { s1: string; s2: string } | null {
  const parts = detailScore.trim().split('-');
  if (parts.length === 2 && !parts[0].includes(',') && !parts[1].includes(',')) {
    return { s1: parts[0].trim(), s2: parts[1].trim() };
  }
  return null;
}

export const QuickMatchEntry: React.FC = () => {
  const { activeClub } = useClub();
  const { isAdminOfClub, getAuthTokenForClub, getAccessTokenForClub, handleClubAccessError } = useAuth();
  const accessToken = activeClub ? getAccessTokenForClub(activeClub.id) : undefined;
  const MATCH_PAGE_SIZE = 20;
  const [members, setMembers] = useState<Member[]>([]);
  const [recentMatches, setRecentMatches] = useState<Match[]>([]);
  const [matchTotal, setMatchTotal] = useState(0);
  const [incompleteCount, setIncompleteCount] = useState(0);
  const [matchPage, setMatchPage] = useState(1);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [scoreError, setScoreError] = useState<string | null>(null);
  const submitLockRef = useRef(false);

  const isClubAdmin = activeClub ? isAdminOfClub(activeClub.id) : false;

  // Thể thức thi đấu (Đôi 2-2 / Đơn 1-1)
  const [matchType, setMatchType] = useState<'doubles' | 'singles'>('doubles');

  // Đội 1
  const [t1m1, setT1m1] = useState<Member | null>(null);
  const [t1m2, setT1m2] = useState<Member | null>(null);
  const [t1Custom1, setT1Custom1] = useState('');
  const [t1Custom2, setT1Custom2] = useState('');

  // Đội 2
  const [t2m1, setT2m1] = useState<Member | null>(null);
  const [t2m2, setT2m2] = useState<Member | null>(null);
  const [t2Custom1, setT2Custom1] = useState('');
  const [t2Custom2, setT2Custom2] = useState('');

  // Tỉ số 1 trận quyết định (nhập trực tiếp 2 số, không tính SET)
  const [scoreTeam1, setScoreTeam1] = useState<string>('');
  const [scoreTeam2, setScoreTeam2] = useState<string>('');

  // Mức phạt thua
  const [lossFee, setLossFee] = useState<number>(20000);

  // Nhập tỉ số trực tiếp
  const [liveMatches, setLiveMatches] = useState<Record<number, LiveSnapshot>>({});
  const [startingLive, setStartingLive] = useState(false);
  const [liveStartError, setLiveStartError] = useState<string | null>(null);
  const finalizedRefreshRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    if (activeClub) {
      setLossFee(activeClub.defaultLossFeePerPlayer || 20000);
      loadClubData(activeClub.id, 1);
      finalizedRefreshRef.current = new Set();
    }
  }, [activeClub?.id, accessToken]);

  const refreshAfterLiveEnd = (liveId: number) => {
    if (!activeClub) return;
    if (finalizedRefreshRef.current.has(liveId)) return;
    finalizedRefreshRef.current.add(liveId);
    void loadClubData(activeClub.id, 1);
  };

  const upsertLiveSummary = (item: LiveSnapshot) => {
    if (!item || typeof item.id !== 'number' || item.kind !== 'club') return;
    if (item.status !== 'live') {
      setLiveMatches(current => {
        if (!(item.id in current)) return current;
        const next = { ...current };
        delete next[item.id];
        return next;
      });
      refreshAfterLiveEnd(item.id);
      return;
    }
    setLiveMatches(current => {
      const existing = current[item.id];
      if (existing && item.seq < existing.seq) return current;
      return { ...current, [item.id]: item };
    });
  };

  const liveStream = useLiveStream({
    url: activeClub ? `/api/clubs/${activeClub.id}/live/stream` : null,
    headers: getAuthHeaders(accessToken),
    enabled: Boolean(activeClub && accessToken),
    stopOnEvents: ['expired', 'access_revoked'],
    onEvent: (event, data) => {
      if (event === 'snapshot') {
        const list: LiveSnapshot[] = Array.isArray(data?.liveMatches) ? data.liveMatches : [];
        const next: Record<number, LiveSnapshot> = {};
        for (const item of list) {
          if (item && item.kind === 'club' && item.status === 'live') next[item.id] = item;
        }
        setLiveMatches(current => {
          for (const id of Object.keys(current)) {
            if (!(Number(id) in next)) refreshAfterLiveEnd(Number(id));
          }
          return next;
        });
        return;
      }
      if (event === 'live_update' && data && typeof data === 'object') {
        upsertLiveSummary(data as LiveSnapshot);
      }
    },
  });

  const handleLiveAdminChanged = (snap: LiveSnapshot) => {
    if (!snap || snap.kind !== 'club') return;
    if (snap.status === 'live') {
      setLiveMatches(current => {
        const existing = current[snap.id];
        if (existing && snap.seq < existing.seq) return current;
        return { ...current, [snap.id]: snap };
      });
    } else {
      setLiveMatches(current => {
        if (!(snap.id in current)) return current;
        const next = { ...current };
        delete next[snap.id];
        return next;
      });
      refreshAfterLiveEnd(snap.id);
    }
  };

  const loadClubData = async (clubId: number, page: number = 1) => {
    try {
      if (page === 1) setLoading(true);
      else setLoadingMore(true);
      const [membersData, matchesData] = await Promise.all([
        api.getMembers(clubId, accessToken),
        api.getMatches(clubId, accessToken, page, MATCH_PAGE_SIZE),
      ]);
      setMembers(membersData);
      setRecentMatches((current) =>
        page === 1
          ? matchesData.items
          : [...current, ...matchesData.items.filter((item) => !current.some((m) => m.id === item.id))]
      );
      setMatchTotal(matchesData.total);
      setIncompleteCount(matchesData.incompleteCount);
      setMatchPage(matchesData.page);
    } catch (err: any) {
      console.error('Failed to load match data:', err);
      handleClubAccessError(clubId, err);
      if (page === 1) {
        setMembers([]);
        setRecentMatches([]);
        setMatchTotal(0);
        setIncompleteCount(0);
      }
      setErrorMsg(err?.message || 'Không thể tải dữ liệu trận đấu.');
    } finally {
      if (page === 1) setLoading(false);
      else setLoadingMore(false);
    }
  };

  const getPlayerDisplayName = (m: Member | null, custom: string, fallback: string) => {
    if (m) return m.nickname ? `${m.name} (${m.nickname})` : m.name;
    if (custom.trim()) return custom.trim();
    return fallback;
  };

  const nameT1P1 = getPlayerDisplayName(t1m1, t1Custom1, 'VĐV 1');
  const nameT1P2 = getPlayerDisplayName(t1m2, t1Custom2, 'VĐV 2');
  const nameT2P1 = getPlayerDisplayName(t2m1, t2Custom1, 'VĐV 3');
  const nameT2P2 = getPlayerDisplayName(t2m2, t2Custom2, 'VĐV 4');

  const team1FinalName = matchType === 'doubles' ? `${nameT1P1} & ${nameT1P2}` : nameT1P1;
  const team2FinalName = matchType === 'doubles' ? `${nameT2P1} & ${nameT2P2}` : nameT2P1;

  const s1 = scoreTeam1.trim() === '' ? 0 : Number(scoreTeam1);
  const s2 = scoreTeam2.trim() === '' ? 0 : Number(scoreTeam2);
  const hasScore = scoreTeam1.trim() !== '' && scoreTeam2.trim() !== '';
  const winnerTeam: 1 | 2 = s1 >= s2 ? 1 : 2;

  const loserCount = matchType === 'singles' ? 1 : 2;
  const totalFundCalculated = loserCount * lossFee;
  const losingTeamName = winnerTeam === 1 ? team2FinalName : team1FinalName;
  const winningTeamName = winnerTeam === 1 ? team1FinalName : team2FinalName;

  const handleSwapTeams = () => {
    const tempM1 = t1m1;
    const tempM2 = t1m2;
    const tempC1 = t1Custom1;
    const tempC2 = t1Custom2;

    setT1m1(t2m1);
    setT1m2(t2m2);
    setT1Custom1(t2Custom1);
    setT1Custom2(t2Custom2);

    setT2m1(tempM1);
    setT2m2(tempM2);
    setT2Custom1(tempC1);
    setT2Custom2(tempC2);
  };

  const validateScore = (): string | null => {
    const raw1 = scoreTeam1.trim();
    const raw2 = scoreTeam2.trim();
    if (raw1 === '' || raw2 === '') {
      return 'Vui lòng nhập tỉ số cho cả hai bên.';
    }
    if (!/^\d+$/.test(raw1) || !/^\d+$/.test(raw2)) {
      return 'Tỉ số phải là số nguyên không âm (ví dụ: 21).';
    }
    if (Number(raw1) > 99 || Number(raw2) > 99) {
      return 'Tỉ số hợp lệ trong khoảng 0 đến 99.';
    }
    if (Number(raw1) === Number(raw2)) {
      return 'Tỉ số cầu lông không có hòa. Vui lòng kiểm tra lại điểm số.';
    }
    return null;
  };

  const handleSubmitMatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeClub) return;
    if (submitLockRef.current) return;
    if (!isClubAdmin) {
      setErrorMsg('Chỉ Admin CLB mới có quyền ghi trận đấu. Vui lòng đăng nhập Admin.');
      return;
    }

    const scoreProblem = validateScore();
    if (scoreProblem) {
      setScoreError(scoreProblem);
      setErrorMsg(null);
      return;
    }

    submitLockRef.current = true;
    setScoreError(null);
    setErrorMsg(null);
    try {
      setSubmitting(true);
      const detailScore = `${Number(scoreTeam1)}-${Number(scoreTeam2)}`;

      const payload = {
        matchType,
        team1Player1Id: t1m1?.id || null,
        team1Player2Id: matchType === 'doubles' ? t1m2?.id || null : null,
        team1Name: team1FinalName,
        team2Player1Id: t2m1?.id || null,
        team2Player2Id: matchType === 'doubles' ? t2m2?.id || null : null,
        team2Name: team2FinalName,
        detailScore,
        winnerTeam,
        lossFeePerPlayer: lossFee,
      };

      await api.createMatch(activeClub.id, payload, getAuthTokenForClub(activeClub.id));

      confetti({
        particleCount: 75,
        spread: 60,
        origin: { y: 0.7 },
        colors: ['#10b981', '#06b6d4', '#f59e0b', '#ec4899'],
      });

      setSuccessMsg(`🎉 Đã lưu: ${winningTeamName} thắng ${detailScore}! ${losingTeamName} nộp +${totalFundCalculated.toLocaleString('vi-VN')}đ.`);
      setTimeout(() => setSuccessMsg(null), 5000);

      setScoreTeam1('');
      setScoreTeam2('');

      await loadClubData(activeClub.id, 1);
    } catch (err: any) {
      console.error('Error submitting match:', err);
      setErrorMsg(err.message || 'Không thể ghi nhận trận đấu. Vui lòng thử lại.');
    } finally {
      setSubmitting(false);
      submitLockRef.current = false;
    }
  };

  const handleDeleteMatch = async (matchId: number) => {
    if (!activeClub || !isClubAdmin) return;
    if (!confirm('Xóa trận đấu này và trừ lại tiền phạt trong sổ quỹ?')) return;

    try {
      await api.deleteMatch(activeClub.id, matchId, getAuthTokenForClub(activeClub.id));
      await loadClubData(activeClub.id, 1);
    } catch (err: any) {
      setErrorMsg(err.message || 'Chỉ Admin mới có quyền xóa trận đấu.');
    }
  };

  const handleStartLive = async () => {
    if (!activeClub || !isClubAdmin || startingLive) return;
    const adminToken = getAuthTokenForClub(activeClub.id);
    if (!adminToken) {
      setLiveStartError('Cần đăng nhập Admin CLB để bắt đầu nhập tỉ số trực tiếp.');
      return;
    }
    const team1HasPlayer = Boolean(
      t1m1 || t1Custom1.trim() || (matchType === 'doubles' && (t1m2 || t1Custom2.trim()))
    );
    const team2HasPlayer = Boolean(
      t2m1 || t2Custom1.trim() || (matchType === 'doubles' && (t2m2 || t2Custom2.trim()))
    );
    if (!team1HasPlayer || !team2HasPlayer) {
      setLiveStartError('Vui lòng chọn hoặc nhập tên VĐV cho cả hai đội trước khi bắt đầu trực tiếp.');
      return;
    }
    setStartingLive(true);
    setLiveStartError(null);
    setErrorMsg(null);
    try {
      const res = await api.createLive(
        activeClub.id,
        {
          kind: 'club',
          matchType,
          team1Player1Id: t1m1?.id || null,
          team1Player2Id: matchType === 'doubles' ? t1m2?.id || null : null,
          team1Name: team1FinalName,
          team2Player1Id: t2m1?.id || null,
          team2Player2Id: matchType === 'doubles' ? t2m2?.id || null : null,
          team2Name: team2FinalName,
          lossFeePerPlayer: lossFee,
        },
        { token: adminToken }
      );
      handleLiveAdminChanged(res.live);
      const targetPath = `/referee/admin/${activeClub.id}/${res.live.id}`;
      window.history.pushState({}, '', targetPath);
      window.dispatchEvent(new Event('varena:pathchange'));
    } catch (err: any) {
      setLiveStartError(err?.message || 'Không thể bắt đầu nhập tỉ số trực tiếp.');
    } finally {
      setStartingLive(false);
    }
  };

  const liveMatchList = Object.values(liveMatches).sort((a, b) => b.id - a.id);

  return (
    <div className="space-y-5">
      {/* Quick Status Toast */}
      {successMsg && (
        <div className="p-3.5 rounded-2xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 flex items-center gap-2.5 text-xs sm:text-sm font-semibold animate-in fade-in slide-in-from-top-2">
          <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
          <span className="min-w-0 break-words">{successMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div className="p-3.5 rounded-2xl bg-rose-500/15 border border-rose-500/40 text-rose-300 flex items-center gap-2.5 text-xs sm:text-sm font-semibold animate-in fade-in slide-in-from-top-2">
          <AlertCircle className="w-5 h-5 text-rose-400 shrink-0" />
          <span className="min-w-0 break-words">{errorMsg}</span>
        </div>
      )}

      {/* Main Form - Mobile First Design */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl sm:rounded-3xl p-4 sm:p-6 shadow-2xl">
        <form onSubmit={handleSubmitMatch} noValidate className="space-y-4">
          
          {/* Header & Thể thức 1-1 / 2-2 Toggle */}
          <div className="flex items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-black text-white flex items-center gap-1.5">
                <Zap className="w-5 h-5 text-emerald-400 fill-emerald-400 shrink-0" />
                <span className="truncate">Ghi Nhanh Trận Đấu</span>
              </h2>
              <span className="text-[11px] text-slate-400 block">
                Ngày:{' '}
                <strong className="text-emerald-400 font-semibold">
                  {new Date().toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}
                </strong>
              </span>
            </div>

            <div className="flex bg-slate-950 p-1 rounded-xl border border-slate-800 text-xs font-bold shrink-0">
              <button
                type="button"
                onClick={() => setMatchType('doubles')}
                className={`px-2.5 sm:px-3 py-1.5 rounded-lg transition cursor-pointer ${
                  matchType === 'doubles'
                    ? 'bg-emerald-500 text-slate-950 shadow'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Đôi (2-2)
              </button>
              <button
                type="button"
                onClick={() => setMatchType('singles')}
                className={`px-2.5 sm:px-3 py-1.5 rounded-lg transition cursor-pointer ${
                  matchType === 'singles'
                    ? 'bg-emerald-500 text-slate-950 shadow'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Đơn (1-1)
              </button>
            </div>
          </div>

          {/* VĐV Đội 1 & Đội 2 */}
          <div className="space-y-2.5">
            {/* Đội 1 Card */}
            <div className={`p-3.5 rounded-2xl border transition relative z-30 ${
              hasScore && winnerTeam === 1 
                ? 'bg-emerald-950/30 border-emerald-500/60 ring-1 ring-emerald-500/30' 
                : 'bg-slate-900 border-slate-800'
            }`}>
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-black uppercase text-emerald-400 flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-400"></span>
                  Đội 1
                  {hasScore && winnerTeam === 1 && (
                    <span className="bg-emerald-500 text-slate-950 text-[10px] px-2 py-0.5 rounded-full font-black ml-1">
                      👑 Thắng
                    </span>
                  )}
                </span>
                {hasScore && winnerTeam === 2 && (
                  <span className="text-[11px] text-amber-400 font-bold">
                    Nộp -{(lossFee * loserCount).toLocaleString('vi-VN')}đ
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <PlayerSearchInput
                  label={matchType === 'doubles' ? 'VĐV 1 (Đội 1)' : 'VĐV Đội 1'}
                  selectedMember={t1m1}
                  customName={t1Custom1}
                  onSelect={setT1m1}
                  onCustomChange={setT1Custom1}
                  onClear={() => { setT1m1(null); setT1Custom1(''); }}
                  members={members}
                  placeholder="Gõ tên tìm VĐV 1..."
                  accentColor="emerald"
                />

                {matchType === 'doubles' && (
                  <PlayerSearchInput
                    label="VĐV 2 (Đội 1)"
                    selectedMember={t1m2}
                    customName={t1Custom2}
                    onSelect={setT1m2}
                    onCustomChange={setT1Custom2}
                    onClear={() => { setT1m2(null); setT1Custom2(''); }}
                    members={members}
                    placeholder="Gõ tên tìm VĐV 2..."
                    accentColor="emerald"
                  />
                )}
              </div>
            </div>

            {/* Quick Swap Button */}
            <div className="flex justify-center -my-1 relative z-20">
              <button
                type="button"
                onClick={handleSwapTeams}
                className="px-2.5 py-1 rounded-full bg-slate-800 border border-slate-700 text-slate-300 hover:text-white hover:bg-slate-700 text-xs font-semibold flex items-center gap-1 shadow cursor-pointer active:scale-95 transition"
                title="Đổi chỗ Đội 1 và Đội 2"
              >
                <RefreshCw className="w-3 h-3" />
                <span className="text-[10px]">Đổi bên</span>
              </button>
            </div>

            {/* Đội 2 Card */}
            <div className={`p-3.5 rounded-2xl border transition relative z-10 ${
              hasScore && winnerTeam === 2 
                ? 'bg-cyan-950/30 border-cyan-500/60 ring-1 ring-cyan-500/30' 
                : 'bg-slate-900 border-slate-800'
            }`}>
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-black uppercase text-cyan-400 flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-cyan-400"></span>
                  Đội 2
                  {hasScore && winnerTeam === 2 && (
                    <span className="bg-cyan-500 text-slate-950 text-[10px] px-2 py-0.5 rounded-full font-black ml-1">
                      👑 Thắng
                    </span>
                  )}
                </span>
                {hasScore && winnerTeam === 1 && (
                  <span className="text-[11px] text-amber-400 font-bold">
                    Nộp -{(lossFee * loserCount).toLocaleString('vi-VN')}đ
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <PlayerSearchInput
                  label={matchType === 'doubles' ? 'VĐV 1 (Đội 2)' : 'VĐV Đội 2'}
                  selectedMember={t2m1}
                  customName={t2Custom1}
                  onSelect={setT2m1}
                  onCustomChange={setT2Custom1}
                  onClear={() => { setT2m1(null); setT2Custom1(''); }}
                  members={members}
                  placeholder="Gõ tên tìm VĐV 3..."
                  accentColor="cyan"
                />

                {matchType === 'doubles' && (
                  <PlayerSearchInput
                    label="VĐV 2 (Đội 2)"
                    selectedMember={t2m2}
                    customName={t2Custom2}
                    onSelect={setT2m2}
                    onCustomChange={setT2Custom2}
                    onClear={() => { setT2m2(null); setT2Custom2(''); }}
                    members={members}
                    placeholder="Gõ tên tìm VĐV 4..."
                    accentColor="cyan"
                  />
                )}
              </div>
            </div>
          </div>

          {/* Ô KẾT QUẢ NHẬP TRỰC TIẾP 2 SỐ - KHÔNG SET, KHÔNG PRESET RƯỜM RÀ */}
          <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-extrabold uppercase tracking-wider text-slate-300">
                Nhập Tỉ Số Trận Đấu
              </label>
              <span className="text-[11px] text-slate-400">
                1 trận quyết định thắng thua
              </span>
            </div>

            <div className="grid grid-cols-5 items-center gap-2">
              <div className="col-span-2 text-center min-w-0">
                <span className="text-[11px] font-bold text-emerald-400 block mb-1 truncate">
                  Đội 1
                </span>
                <input
                  type="number"
                  inputMode="numeric"
                  placeholder="21"
                  value={scoreTeam1}
                  onChange={(e) => {
                    setScoreTeam1(e.target.value);
                    setScoreError(null);
                  }}
                  aria-invalid={Boolean(scoreError)}
                  className={`w-full h-16 sm:h-20 bg-slate-900 border-2 rounded-2xl text-center text-3xl sm:text-4xl font-mono font-black text-emerald-400 placeholder-slate-700 focus:outline-none focus:ring-2 ${
                    scoreError
                      ? 'border-rose-500/70 focus:border-rose-400 focus:ring-rose-500/20'
                      : 'border-emerald-500/50 focus:border-emerald-400 focus:ring-emerald-500/20'
                  }`}
                />
              </div>

              <div className="col-span-1 text-center font-black text-2xl text-slate-600 pt-5">
                :
              </div>

              <div className="col-span-2 text-center min-w-0">
                <span className="text-[11px] font-bold text-cyan-400 block mb-1 truncate">
                  Đội 2
                </span>
                <input
                  type="number"
                  inputMode="numeric"
                  placeholder="18"
                  value={scoreTeam2}
                  onChange={(e) => {
                    setScoreTeam2(e.target.value);
                    setScoreError(null);
                  }}
                  aria-invalid={Boolean(scoreError)}
                  className={`w-full h-16 sm:h-20 bg-slate-900 border-2 rounded-2xl text-center text-3xl sm:text-4xl font-mono font-black text-cyan-400 placeholder-slate-700 focus:outline-none focus:ring-2 ${
                    scoreError
                      ? 'border-rose-500/70 focus:border-rose-400 focus:ring-rose-500/20'
                      : 'border-cyan-500/50 focus:border-cyan-400 focus:ring-cyan-500/20'
                  }`}
                />
              </div>
            </div>

            {scoreError && (
              <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-400">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{scoreError}</span>
              </div>
            )}
          </div>

          {/* Banner Thống kê Tiền Quỹ Nộp */}
          <div className="p-3.5 rounded-2xl bg-gradient-to-r from-amber-500/15 to-emerald-500/15 border border-amber-500/30 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="text-xl shrink-0">💰</span>
              <div className="min-w-0">
                <span className="text-[11px] text-slate-400 block">Tiền quỹ bên thua nộp:</span>
                <span className="text-xs font-bold text-slate-200 block truncate">
                  {loserCount} người × {lossFee.toLocaleString('vi-VN')}đ
                </span>
              </div>
            </div>

            <div className="text-right shrink-0">
              <span className="text-lg sm:text-xl font-black text-amber-400 font-mono block">
                +{totalFundCalculated.toLocaleString('vi-VN')}đ
              </span>
            </div>
          </div>

          {/* Submit Button */}
          {isClubAdmin ? (
            <div className="space-y-2">
              <button
                type="submit"
                disabled={submitting}
                className="w-full py-4 rounded-2xl bg-gradient-to-r from-emerald-500 via-teal-500 to-emerald-400 text-slate-950 font-black text-sm sm:text-base shadow-xl shadow-emerald-500/25 active:scale-[0.98] transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {submitting ? (
                  <span>Đang lưu trận đấu...</span>
                ) : (
                  <>
                    <Zap className="w-5 h-5 fill-slate-950 shrink-0" />
                    <span>LƯU TRẬN ĐẤU (+{totalFundCalculated.toLocaleString('vi-VN')}đ QUỸ)</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => void handleStartLive()}
                disabled={startingLive}
                className="w-full py-3 rounded-2xl border-2 border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-rose-200 font-black text-xs sm:text-sm transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                data-testid="quick-start-live"
              >
                <Radio className="w-4 h-4 shrink-0" />
                <span>
                  {startingLive ? 'Đang bắt đầu...' : 'Bắt đầu trận'}
                </span>
              </button>
              {liveStartError && (
                <div
                  className="flex items-center gap-1.5 text-xs font-semibold text-rose-400"
                  data-testid="quick-live-start-error"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{liveStartError}</span>
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-center justify-center gap-2 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs font-semibold text-amber-300">
              <Lock className="w-4 h-4 shrink-0" />
              <span>Chế độ xem — cần đăng nhập Admin để ghi trận</span>
            </div>
          )}
        </form>
      </div>

      {/* TRẬN ĐANG THI ĐẤU TRỰC TIẾP */}
      {liveMatchList.length > 0 && (
        <div className="space-y-3" data-testid="quick-live-section">
          <div className="flex items-center justify-between gap-2 px-1">
            <h3 className="text-sm font-extrabold text-white flex items-center gap-1.5">
              <Radio className="w-4 h-4 text-rose-400 animate-pulse shrink-0" />
              <span>Trận Đang Đấu Trực Tiếp ({liveMatchList.length})</span>
            </h3>
            {liveStream.status !== 'live' && (
              <span className="text-[10px] font-bold text-amber-300">
                Đang nối lại kênh trực tiếp…
              </span>
            )}
          </div>
          <div className="space-y-2.5">
            {liveMatchList.map(item => {
              const current =
                item.state?.periods?.[item.state.currentPeriod] || [
                  item.score.team1,
                  item.score.team2,
                ];
              return (
                <div
                  key={item.id}
                  className="p-3.5 rounded-2xl bg-rose-500/5 border border-rose-500/30 space-y-2.5"
                  data-testid={`quick-live-card-${item.id}`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 text-[10px] font-black uppercase text-rose-300">
                      <span className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-pulse" />
                      Đang thi đấu
                    </span>
                    <span className="text-slate-400 truncate">
                      {item.matchType === 'doubles' ? 'Đôi 2-2' : 'Đơn 1-1'} · {item.rules.label}
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-3 px-2.5 py-2 rounded-xl bg-slate-950/60">
                      <span className="text-xs sm:text-sm font-bold text-slate-100 break-words line-clamp-2">
                        {item.team1Name}
                      </span>
                      <span
                        className="font-display text-2xl font-black text-white tabular-nums shrink-0"
                        data-testid={`quick-live-score-1-${item.id}`}
                      >
                        {current[0]}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3 px-2.5 py-2 rounded-xl bg-slate-950/60">
                      <span className="text-xs sm:text-sm font-bold text-slate-100 break-words line-clamp-2">
                        {item.team2Name}
                      </span>
                      <span
                        className="font-display text-2xl font-black text-white tabular-nums shrink-0"
                        data-testid={`quick-live-score-2-${item.id}`}
                      >
                        {current[1]}
                      </span>
                    </div>
                  </div>
                  {item.state.periods.length > 1 && (
                    <p className="text-[11px] text-slate-400 font-mono">
                      {item.state.periods.map(([a, b], idx) => `Ván ${idx + 1}: ${a}-${b}`).join(' · ')}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center justify-end gap-2 pt-0.5">
                    {isClubAdmin && activeClub ? (
                      <a
                        href={`/referee/admin/${activeClub.id}/${item.id}`}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 px-2.5 py-1.5 text-[11px] font-black text-slate-950 transition"
                        data-testid={`quick-live-manage-${item.id}`}
                      >
                        <Radio className="w-3.5 h-3.5" />
                        Nhập điểm &amp; Chốt tỉ số
                      </a>
                    ) : (
                      <a
                        href={`/live/${item.id}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 px-2.5 py-1.5 text-[11px] font-bold text-slate-200 transition"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Xem trận đấu
                      </a>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* DANH SÁCH TRẬN ĐẤU VỪA DIỄN RA - MOBILE FIRST CLEAN CARDS */}
      <div className="space-y-3">
        <div className="flex items-center justify-between px-1">
          <h3 className="text-sm font-extrabold text-white flex items-center gap-1.5">
            <Flame className="w-4 h-4 text-amber-400 shrink-0" />
            <span>Trận Đấu Vừa Diễn Ra ({matchTotal})</span>
          </h3>
          {incompleteCount > 0 && (
            <span className="text-[10px] font-bold text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-full px-2 py-0.5">
              {incompleteCount} trận thiếu quỹ
            </span>
          )}
          {!isClubAdmin && (
            <span className="text-[10px] text-slate-500">Chế độ xem</span>
          )}
        </div>

        <div className="space-y-2.5">
          {loading ? (
            <div className="p-6 text-center text-xs text-slate-400">Đang tải lịch sử trận đấu...</div>
          ) : recentMatches.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-400 bg-slate-900 rounded-2xl border border-slate-800">
              Chưa có trận nào được ghi nhận. Hãy nhập trận đầu tiên ở trên!
            </div>
          ) : (
            recentMatches.map((m) => {
              const isT1Winner = m.winnerTeam === 1;
              const loserName = isT1Winner ? m.team2Name : m.team1Name;
              const parsed = parseSingleScore(m.detailScore);

              return (
                <div
                  key={m.id}
                  className="p-3.5 rounded-2xl bg-slate-900 border border-slate-800 space-y-2.5 overflow-hidden"
                >
                  {/* Top Meta Row */}
                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold shrink-0 ${
                        m.matchType === 'doubles'
                          ? 'bg-emerald-500/15 text-emerald-400'
                          : 'bg-cyan-500/15 text-cyan-400'
                      }`}>
                        {m.matchType === 'doubles' ? 'Đôi 2-2' : 'Đơn 1-1'}
                      </span>
                      <span className="text-slate-500 font-mono truncate">
                        {new Date(m.playedAt).toLocaleDateString('vi-VN', {
                          timeZone: 'Asia/Ho_Chi_Minh',
                          day: '2-digit',
                          month: '2-digit',
                          year: 'numeric',
                        })}{' '}
                        {new Date(m.playedAt).toLocaleTimeString('vi-VN', {
                          timeZone: 'Asia/Ho_Chi_Minh',
                          hour: '2-digit',
                          minute: '2-digit',
                          hour12: false,
                        })}
                      </span>
                    </div>

                    {isClubAdmin && (
                      <button
                        type="button"
                        onClick={() => handleDeleteMatch(m.id)}
                        className="p-1.5 -mr-1 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 transition cursor-pointer shrink-0"
                        title="Xóa trận đấu (Admin)"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {/* Two-Row Mobile Scoreboard - Never Overflows */}
                  <div className="space-y-1.5">
                    {/* Team 1 Row */}
                    <div className={`flex items-center justify-between gap-3 px-2.5 py-2 rounded-xl ${
                      isT1Winner ? 'bg-emerald-500/10 border border-emerald-500/20' : 'bg-slate-950/60'
                    }`}>
                      <div className="flex items-center gap-1.5 min-w-0 flex-1">
                        {isT1Winner ? (
                          <Trophy className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        ) : (
                          <span className="w-3.5 h-3.5 inline-block shrink-0" />
                        )}
                        <span className={`text-xs sm:text-sm break-words line-clamp-2 ${
                          isT1Winner ? 'font-extrabold text-emerald-300' : 'font-medium text-slate-300'
                        }`}>
                          {m.team1Name}
                        </span>
                      </div>
                      <span className={`font-mono text-base sm:text-lg font-black shrink-0 min-w-[28px] text-right ${
                        isT1Winner ? 'text-emerald-400' : 'text-slate-400'
                      }`}>
                        {parsed ? parsed.s1 : (isT1Winner ? 'W' : 'L')}
                      </span>
                    </div>

                    {/* Team 2 Row */}
                    <div className={`flex items-center justify-between gap-3 px-2.5 py-2 rounded-xl ${
                      !isT1Winner ? 'bg-emerald-500/10 border border-emerald-500/20' : 'bg-slate-950/60'
                    }`}>
                      <div className="flex items-center gap-1.5 min-w-0 flex-1">
                        {!isT1Winner ? (
                          <Trophy className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        ) : (
                          <span className="w-3.5 h-3.5 inline-block shrink-0" />
                        )}
                        <span className={`text-xs sm:text-sm break-words line-clamp-2 ${
                          !isT1Winner ? 'font-extrabold text-emerald-300' : 'font-medium text-slate-300'
                        }`}>
                          {m.team2Name}
                        </span>
                      </div>
                      <span className={`font-mono text-base sm:text-lg font-black shrink-0 min-w-[28px] text-right ${
                        !isT1Winner ? 'text-emerald-400' : 'text-slate-400'
                      }`}>
                        {parsed ? parsed.s2 : (!isT1Winner ? 'W' : 'L')}
                      </span>
                    </div>
                  </div>

                  {/* Fallback detail score if multi-part + Fund footer */}
                  <div className="pt-1.5 border-t border-slate-800/80 flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-slate-400 truncate min-w-0">
                      Quỹ thua ({loserName})
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      {!parsed && (
                        <span className="font-mono text-slate-300 bg-slate-800 px-1.5 py-0.5 rounded">
                          {m.detailScore}
                        </span>
                      )}
                      {m.totalFundCollected > 0 && (
                        <span className="font-mono font-bold text-amber-400">
                          +{m.totalFundCollected.toLocaleString('vi-VN')}đ
                        </span>
                      )}
                      {m.missingFund > 0 && (
                        <span
                          className="font-bold text-rose-300 bg-rose-500/15 border border-rose-500/30 px-1.5 py-0.5 rounded"
                          title={`Dự kiến thu ${m.expectedFund.toLocaleString('vi-VN')}đ`}
                        >
                          Thiếu {m.missingFund.toLocaleString('vi-VN')}đ
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
          {!loading && recentMatches.length < matchTotal && (
            <button
              type="button"
              onClick={() => activeClub && loadClubData(activeClub.id, matchPage + 1)}
              disabled={loadingMore}
              className="w-full py-2.5 rounded-xl bg-slate-900 border border-slate-800 hover:border-slate-700 text-xs font-bold text-slate-200 transition cursor-pointer disabled:opacity-50"
            >
              {loadingMore
                ? 'Đang tải thêm...'
                : `Xem thêm (${recentMatches.length}/${matchTotal} trận)`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
