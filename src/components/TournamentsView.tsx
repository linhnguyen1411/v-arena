import React, { useState, useEffect } from 'react';
import confetti from 'canvas-confetti';
import { useClub } from '../context/ClubContext.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { Tournament, TournamentGroup, TournamentTeam, TournamentMatch, Member } from '../types/index.ts';
import { api } from '../services/api.ts';
import { KnockoutBracket, KnockoutMatchDraft } from './KnockoutBracket.tsx';
import { DateInputVn } from './DateInputVn.tsx';
import { 
  Trophy, Medal, Plus, Calendar, Award, Sparkles, 
  Users, CheckCircle2, ChevronRight, Edit3, Flame, X, Eye, Loader2, AlertCircle
} from 'lucide-react';

type SavingAction = 'create' | 'team' | 'score' | 'podium' | 'match' | null;

const GUEST_PLAYER = '__guest__';

function formatDateVn(value?: string | null): string {
  if (!value) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  return match ? `${match[3]}/${match[2]}/${match[1]}` : value;
}

interface ToastState {
  type: 'success' | 'error';
  text: string;
}

export const TournamentsView: React.FC = () => {
  const { activeClub } = useClub();
  const { isAdminOfClub, getAuthTokenForClub } = useAuth();
  const isClubAdmin = activeClub ? isAdminOfClub(activeClub.id) : false;

  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [selectedTourneyId, setSelectedTourneyId] = useState<number | null>(null);
  const [activeTourneyDetail, setActiveTourneyDetail] = useState<{
    tournament: Tournament;
    groups: TournamentGroup[];
    teams: TournamentTeam[];
    matches: TournamentMatch[];
  } | null>(null);

  const [members, setMembers] = useState<Member[]>([]);
  const [loading, setLoading] = useState(false);
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3>(1);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showAddMatchModal, setShowAddMatchModal] = useState(false);
  const [showPodiumModal, setShowPodiumModal] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [scheduleMessage, setScheduleMessage] = useState<string | null>(null);
  const [savingAction, setSavingAction] = useState<SavingAction>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [createFormError, setCreateFormError] = useState<string | null>(null);
  const [teamFormError, setTeamFormError] = useState<string | null>(null);
  const [scoreFormError, setScoreFormError] = useState<string | null>(null);
  const [podiumFormError, setPodiumFormError] = useState<string | null>(null);

  const showToast = (type: ToastState['type'], text: string) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 4000);
  };

  // Add Bracket / Tournament Match Form State
  const [newMatchStage, setNewMatchStage] = useState<KnockoutMatchDraft['stage']>('semi_final');
  const [newMatchRoundName, setNewMatchRoundName] = useState('Bán Kết 1');
  const [newMatchGroupId, setNewMatchGroupId] = useState<string>('');
  const [newMatchTeam1Id, setNewMatchTeam1Id] = useState<string>('');
  const [newMatchTeam2Id, setNewMatchTeam2Id] = useState<string>('');
  const [newMatchScheduledAt, setNewMatchScheduledAt] = useState('');
  const [newMatchOrderIndex, setNewMatchOrderIndex] = useState<number>(1);
  const [matchFormError, setMatchFormError] = useState<string | null>(null);

  // New Tournament Form State
  const [newTourneyName, setNewTourneyName] = useState('');
  const [newTourneyDesc, setNewTourneyDesc] = useState('');
  const [newTourneySport, setNewTourneySport] = useState('Cầu lông');
  const [newTourneyFormat, setNewTourneyFormat] = useState<'group_stage_knockout' | 'round_robin' | 'knockout'>('group_stage_knockout');
  const [newTourneyMatchType, setNewTourneyMatchType] = useState<'doubles' | 'singles'>('doubles');
  const [newTourneyPrize, setNewTourneyPrize] = useState('3.000.000 VNĐ + Cúp Vô Địch');
  const [newTourneyRules, setNewTourneyRules] = useState('Thi đấu 1 trận quyết định (21 điểm).');
  const [newTourneyStartDate, setNewTourneyStartDate] = useState(() =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date())
  );
  const [newTourneyEndDate, setNewTourneyEndDate] = useState('');
  const [groupCount, setGroupCount] = useState<number>(2);

  // New Team Form State
  const [teamName, setTeamName] = useState('');
  const [teamGroupId, setTeamGroupId] = useState<string>('');
  const [player1Id, setPlayer1Id] = useState<string>('');
  const [player2Id, setPlayer2Id] = useState<string>('');
  const [player1GuestName, setPlayer1GuestName] = useState('');
  const [player2GuestName, setPlayer2GuestName] = useState('');

  // Match score recording modal (single game, 2 numbers)
  const [recordingMatch, setRecordingMatch] = useState<TournamentMatch | null>(null);
  const [scoreTeam1, setScoreTeam1] = useState<number | ''>('');
  const [scoreTeam2, setScoreTeam2] = useState<number | ''>('');
  const [matchWinnerTeamId, setMatchWinnerTeamId] = useState<number | null>(null);

  // Podium Form
  const [champName, setChampName] = useState('');
  const [runnerUpName, setRunnerUpName] = useState('');
  const [thirdPlaceName, setThirdPlaceName] = useState('');

  useEffect(() => {
    if (activeClub) {
      loadTournaments(activeClub.id);
      api.getMembers(activeClub.id).then(setMembers).catch(console.error);
    }
  }, [activeClub]);

  const loadTournaments = async (clubId: number) => {
    try {
      setLoading(true);
      const list = await api.getTournaments(clubId);
      setTournaments(list);
      if (list.length > 0) {
        setSelectedTourneyId(list[0].id);
        await loadDetail(list[0].id);
      } else {
        setSelectedTourneyId(null);
        setActiveTourneyDetail(null);
        if (isClubAdmin) {
          setShowCreateModal(true);
          setWizardStep(1);
        }
      }
    } catch (err) {
      console.error('Failed to load tournaments:', err);
    } finally {
      setLoading(false);
    }
  };

  const loadDetail = async (tourneyId: number) => {
    try {
      const detail = await api.getTournamentDetail(tourneyId);
      setActiveTourneyDetail(detail);
      setChampName(detail.tournament.championTeam || '');
      setRunnerUpName(detail.tournament.runnerUpTeam || '');
      setThirdPlaceName(detail.tournament.thirdPlaceTeam || '');
    } catch (err) {
      console.error('Failed to load tournament detail:', err);
    }
  };

  const handleCreateTournament = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeClub || savingAction) return;
    if (!isClubAdmin) {
      setCreateFormError('Chỉ Admin CLB mới có quyền tạo giải đấu. Vui lòng đăng nhập Admin.');
      return;
    }
    if (!newTourneyName.trim()) {
      setCreateFormError('Vui lòng nhập tên giải đấu.');
      return;
    }

    setSavingAction('create');
    setCreateFormError(null);
    try {
      const created = await api.createTournament(activeClub.id, {
        name: newTourneyName.trim(),
        description: newTourneyDesc,
        sport: newTourneySport,
        format: newTourneyFormat,
        matchType: newTourneyMatchType,
        prizePool: newTourneyPrize,
        rulesNote: newTourneyRules,
        startDate: newTourneyStartDate,
        endDate: newTourneyEndDate,
        groupCount,
      }, getAuthTokenForClub(activeClub.id));

      setShowCreateModal(false);
      setNewTourneyName('');
      setNewTourneyDesc('');
      setScheduleMessage(null);
      await loadTournaments(activeClub.id);
      setSelectedTourneyId(created.id);
      await loadDetail(created.id);
      setWizardStep(2);
      showToast('success', 'Đã tạo giải đấu. Tiếp tục thêm đội ở bước 2.');
    } catch (err: any) {
      console.error('Failed to create tournament:', err);
      setCreateFormError(err.message || 'Không thể tạo giải đấu.');
    } finally {
      setSavingAction(null);
    }
  };

  const handleAddTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTourneyId || !activeClub || savingAction) return;
    if (!isClubAdmin) {
      setTeamFormError('Chỉ Admin CLB mới có quyền thêm đội vào giải. Vui lòng đăng nhập Admin.');
      return;
    }
    if (!teamName.trim()) {
      setTeamFormError('Vui lòng nhập tên đội hoặc cặp đấu.');
      return;
    }

    const isDoubles = activeTourneyDetail?.tournament.matchType === 'doubles';
    const player1IsGuest = player1Id === GUEST_PLAYER;
    const player2IsGuest = isDoubles && player2Id === GUEST_PLAYER;
    if (player1IsGuest && !player1GuestName.trim()) {
      setTeamFormError('Vui lòng nhập tên VĐV khách hoặc bỏ chọn "Khách ngoài CLB".');
      return;
    }
    if (player2IsGuest && !player2GuestName.trim()) {
      setTeamFormError('Vui lòng nhập tên VĐV khách hoặc bỏ chọn "Khách ngoài CLB".');
      return;
    }

    const player1 = player1Id && !player1IsGuest ? Number(player1Id) : null;
    const player2 = isDoubles && player2Id && !player2IsGuest ? Number(player2Id) : null;
    if (player1 !== null && player1 === player2) {
      setTeamFormError('Một VĐV không thể thi đấu ở cả hai vị trí.');
      return;
    }

    setSavingAction('team');
    setTeamFormError(null);
    try {
      await api.addTournamentTeam(selectedTourneyId, {
        name: teamName.trim(),
        groupId: teamGroupId ? Number(teamGroupId) : null,
        player1Id: player1,
        player2Id: player2,
        player1Name: player1IsGuest ? player1GuestName.trim() : null,
        player2Name: player2IsGuest ? player2GuestName.trim() : null,
      }, getAuthTokenForClub(activeClub.id));

      setTeamName('');
      setTeamGroupId('');
      setPlayer1Id('');
      setPlayer2Id('');
      setPlayer1GuestName('');
      setPlayer2GuestName('');
      setScheduleMessage(null);
      await loadDetail(selectedTourneyId);
      showToast('success', 'Đã thêm đội vào giải.');
    } catch (err: any) {
      console.error('Failed to add team:', err);
      setTeamFormError(err.message || 'Không thể thêm đội thi đấu.');
    } finally {
      setSavingAction(null);
    }
  };

  const handleUpdateMatchScore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTourneyId || !recordingMatch || !activeClub || savingAction) return;
    if (!isClubAdmin) {
      setScoreFormError('Chỉ Admin CLB mới có quyền nhập tỉ số giải đấu. Vui lòng đăng nhập Admin.');
      return;
    }

    if (scoreTeam1 === '' || scoreTeam2 === '') {
      setScoreFormError('Vui lòng nhập tỉ số cho cả hai bên.');
      return;
    }
    const s1 = Number(scoreTeam1);
    const s2 = Number(scoreTeam2);
    if (!Number.isInteger(s1) || !Number.isInteger(s2) || s1 < 0 || s2 < 0) {
      setScoreFormError('Tỉ số phải là số nguyên không âm.');
      return;
    }
    if (s1 === s2) {
      setScoreFormError('Tỉ số không hợp lệ: hai đội không thể hòa. Vui lòng nhập lại.');
      return;
    }
    const autoWinner = s1 > s2 ? recordingMatch.team1Id : recordingMatch.team2Id;
    if (!autoWinner) {
      setScoreFormError('Trận đấu chưa đủ hai đội để xác định đội thắng.');
      return;
    }

    setSavingAction('score');
    setScoreFormError(null);
    try {
      await api.updateTournamentMatchScore(selectedTourneyId, recordingMatch.id, {
        score: `${s1}-${s2}`,
        winnerTeamId: autoWinner,
        pointsDiff: Math.abs(s1 - s2),
      }, getAuthTokenForClub(activeClub.id));

      setRecordingMatch(null);
      await loadDetail(selectedTourneyId);
      showToast('success', `Đã lưu tỉ số ${s1}-${s2} và cập nhật bảng xếp hạng.`);
    } catch (err: any) {
      console.error('Failed to update match score:', err);
      setScoreFormError(err.message || 'Không thể cập nhật kết quả trận.');
    } finally {
      setSavingAction(null);
    }
  };

  const handleSavePodium = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTourneyId || !activeClub || savingAction) return;
    if (!isClubAdmin) {
      setPodiumFormError('Chỉ Admin CLB mới có quyền cập nhật bục vinh danh. Vui lòng đăng nhập Admin.');
      return;
    }
    if (!champName.trim()) {
      setPodiumFormError('Vui lòng nhập tên đội vô địch (Hạng 1).');
      return;
    }

    setSavingAction('podium');
    setPodiumFormError(null);
    try {
      await api.updateTournamentPodium(selectedTourneyId, {
        championTeam: champName.trim(),
        runnerUpTeam: runnerUpName,
        thirdPlaceTeam: thirdPlaceName,
        status: 'completed',
      }, getAuthTokenForClub(activeClub.id));

      setShowPodiumModal(false);
      confetti({
        particleCount: 150,
        spread: 100,
        origin: { y: 0.5 },
        colors: ['#f59e0b', '#e2e8f0', '#b45309', '#10b981'],
      });

      await loadDetail(selectedTourneyId);
      showToast('success', 'Đã lưu bục vinh danh.');
    } catch (err: any) {
      console.error('Failed to save podium:', err);
      setPodiumFormError(err.message || 'Không thể lưu kết quả vinh danh.');
    } finally {
      setSavingAction(null);
    }
  };

  const triggerChampionCelebration = () => {
    confetti({
      particleCount: 120,
      spread: 90,
      origin: { y: 0.6 },
      colors: ['#f59e0b', '#fbbf24', '#10b981', '#38bdf8'],
    });
  };

  const openRecordMatchModal = (match: TournamentMatch) => {
    setRecordingMatch(match);
    setScoreTeam1('');
    setScoreTeam2('');
    setScoreFormError(null);
    setMatchWinnerTeamId(null);
  };

  const openPodiumModal = () => {
    setPodiumFormError(null);
    const detail = activeTourneyDetail;
    if (detail) {
      const isPlaceholder = (name?: string | null) =>
        !name || !name.trim() || name === 'Chờ xác định';

      const final = detail.matches.find(
        (m) => m.stage === 'final' && m.status === 'completed' && m.winnerTeamId
      );
      if (final) {
        const winner = detail.teams.find((t) => t.id === final.winnerTeamId);
        const loserId = final.team1Id === final.winnerTeamId ? final.team2Id : final.team1Id;
        const loser = detail.teams.find((t) => t.id === loserId);
        if (winner && isPlaceholder(detail.tournament.championTeam)) {
          setChampName(winner.name);
        }
        if (loser && isPlaceholder(detail.tournament.runnerUpTeam)) {
          setRunnerUpName(loser.name);
        }
      }

      const thirdPlace = detail.matches.find(
        (m) => m.stage === 'third_place' && m.status === 'completed' && m.winnerTeamId
      );
      if (thirdPlace && isPlaceholder(detail.tournament.thirdPlaceTeam)) {
        const bronze = detail.teams.find((t) => t.id === thirdPlace.winnerTeamId);
        if (bronze) setThirdPlaceName(bronze.name);
      }
    }
    setShowPodiumModal(true);
  };

  const openCreateBracketMatchModal = (draft: KnockoutMatchDraft) => {
    setMatchFormError(null);
    setNewMatchStage(draft.stage);
    setNewMatchRoundName(draft.roundName);
    setNewMatchGroupId('');
    setNewMatchTeam1Id(draft.team1Id ? String(draft.team1Id) : '');
    setNewMatchTeam2Id(draft.team2Id ? String(draft.team2Id) : '');
    setNewMatchScheduledAt('');
    setNewMatchOrderIndex(draft.orderIndex);
    setShowAddMatchModal(true);
  };

  const handleAddTournamentMatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTourneyId || !activeClub || savingAction) return;
    setMatchFormError(null);
    if (!isClubAdmin) {
      setMatchFormError('Chỉ Admin CLB mới có quyền xếp cặp trận. Vui lòng đăng nhập Admin!');
      return;
    }

    if (!newMatchTeam1Id || !newMatchTeam2Id) {
      setMatchFormError('Vui lòng chọn cả Đội 1 và Đội 2');
      return;
    }
    if (newMatchTeam1Id === newMatchTeam2Id) {
      setMatchFormError('Hai đội đối đầu phải khác nhau');
      return;
    }

    setSavingAction('match');
    try {
      await api.addTournamentMatch(
        selectedTourneyId,
        {
          stage: newMatchStage,
          roundName: newMatchRoundName.trim() || 'Trận Vòng Loại',
          groupId: newMatchStage === 'group' && newMatchGroupId ? Number(newMatchGroupId) : null,
          team1Id: Number(newMatchTeam1Id),
          team2Id: Number(newMatchTeam2Id),
          scheduledAt: newMatchScheduledAt.trim(),
          orderIndex: newMatchOrderIndex,
        },
        getAuthTokenForClub(activeClub.id)
      );
      setShowAddMatchModal(false);
      await loadDetail(selectedTourneyId);
      showToast('success', 'Đã tạo cặp trận mới.');
    } catch (err: any) {
      setMatchFormError(err.message || 'Không thể tạo trận đấu');
    } finally {
      setSavingAction(null);
    }
  };

  const handleAutoSchedule = async () => {
    if (!selectedTourneyId || !activeClub) return;
    if (!isClubAdmin) {
      showToast('error', 'Chỉ Admin CLB mới có quyền xếp lịch thi đấu. Vui lòng đăng nhập Admin!');
      return;
    }
    if (activeTourneyDetail && activeTourneyDetail.teams.length < 2) {
      setScheduleMessage('Cần ít nhất 2 đội ở bước 2 trước khi xếp trận.');
      return;
    }

    try {
      setScheduling(true);
      setScheduleMessage(null);
      const result = await api.autoScheduleTournament(
        selectedTourneyId,
        getAuthTokenForClub(activeClub.id)
      );
      await loadDetail(selectedTourneyId);
      setScheduleMessage(result.message);
    } catch (err: any) {
      setScheduleMessage(err.message || 'Không thể xếp trận tự động');
    } finally {
      setScheduling(false);
    }
  };

  const openManualMatch = () => {
    const hasGroupStage = activeTourneyDetail
      ? activeTourneyDetail.tournament.format !== 'knockout'
      : true;
    const teamCount = activeTourneyDetail?.teams.length || 0;
    const knockoutStage = teamCount <= 2 ? 'final' : teamCount <= 4 ? 'semi_final' : 'quarter_final';
    const knockoutLabel = teamCount <= 2 ? 'Chung Kết Vô Địch' : teamCount <= 4 ? 'Bán Kết 1' : 'Tứ Kết 1';
    openCreateBracketMatchModal({
      stage: hasGroupStage ? 'group' : knockoutStage,
      roundName: hasGroupStage ? 'Vòng Bảng' : knockoutLabel,
      orderIndex: (activeTourneyDetail?.matches.length || 0) + 1,
    });
  };

  const formatLabel =
    activeTourneyDetail?.tournament.format === 'round_robin'
      ? 'Vòng tròn tính điểm'
      : activeTourneyDetail?.tournament.format === 'knockout'
        ? 'Loại trực tiếp (Knockout)'
        : 'Chia bảng + Loại trực tiếp';

  const wizardSteps = [
    {
      step: 1 as const,
      title: 'Thông Tin Giải',
      detail: activeTourneyDetail ? 'Đã tạo giải' : 'Chưa tạo giải',
      done: Boolean(activeTourneyDetail),
    },
    {
      step: 2 as const,
      title: 'Đội & Bảng Đấu',
      detail: activeTourneyDetail
        ? `${activeTourneyDetail.teams.length} đội · ${activeTourneyDetail.groups.length} bảng`
        : 'Chưa có đội',
      done: Boolean(activeTourneyDetail && activeTourneyDetail.teams.length > 0),
    },
    {
      step: 3 as const,
      title: 'Xếp Lịch Thi Đấu',
      detail: activeTourneyDetail
        ? `${activeTourneyDetail.matches.length} trận`
        : 'Chưa xếp trận',
      done: Boolean(activeTourneyDetail && activeTourneyDetail.matches.length > 0),
    },
  ];

  const createTournamentForm = (
    <form
      onSubmit={handleCreateTournament}
      noValidate
      className="bg-slate-900/90 rounded-2xl border border-slate-800 p-5 sm:p-6 space-y-4"
    >
      <fieldset disabled={savingAction !== null} className="space-y-4">
      {createFormError && (
        <p className="text-xs font-semibold text-rose-400 flex items-start gap-1.5">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{createFormError}</span>
        </p>
      )}
      <div>
        <label className="text-xs font-bold text-slate-400 block mb-1">Tên Giải Đấu *</label>
        <input
          type="text"
          value={newTourneyName}
          onChange={(e) => { setNewTourneyName(e.target.value); setCreateFormError(null); }}
          placeholder="VD: Giải Cầu Lông Mở Rộng Tân Xuân 2026"
          className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label className="text-xs font-bold text-slate-400 block mb-1">Bộ Môn Thi Đấu</label>
          <select
            value={newTourneySport}
            onChange={(e) => setNewTourneySport(e.target.value)}
            className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
          >
            <option value="Cầu lông">Cầu lông</option>
            <option value="Pickleball">Pickleball</option>
            <option value="Tennis">Tennis</option>
            <option value="Bóng bàn">Bóng bàn</option>
            <option value="Khác">Khác</option>
          </select>
        </div>
        <div>
          <label className="text-xs font-bold text-slate-400 block mb-1">Hình Thức</label>
          <select
            value={newTourneyMatchType}
            onChange={(e: any) => setNewTourneyMatchType(e.target.value)}
            className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
          >
            <option value="doubles">Đôi (2-2)</option>
            <option value="singles">Đơn (1-1)</option>
          </select>
        </div>
        <div>
          <label className="text-xs font-bold text-slate-400 block mb-1">Thể Thức Thi Đấu</label>
          <select
            value={newTourneyFormat}
            onChange={(e: any) => setNewTourneyFormat(e.target.value)}
            className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
          >
            <option value="group_stage_knockout">Chia bảng + Loại trực tiếp</option>
            <option value="round_robin">Vòng tròn tính điểm</option>
            <option value="knockout">Loại trực tiếp (Knockout)</option>
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {newTourneyFormat !== 'knockout' && (
          <div>
            <label className="text-xs font-bold text-slate-400 block mb-1">Số Bảng Đấu</label>
            <select
              value={groupCount}
              onChange={(e) => setGroupCount(Number(e.target.value))}
              className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
            >
              <option value={1}>1 Bảng</option>
              <option value={2}>2 Bảng (A, B)</option>
              <option value={3}>3 Bảng (A, B, C)</option>
              <option value={4}>4 Bảng (A, B, C, D)</option>
            </select>
          </div>
        )}
        <div>
          <label className="text-xs font-bold text-slate-400 block mb-1">Cơ Cấu Giải Thưởng</label>
          <input
            type="text"
            value={newTourneyPrize}
            onChange={(e) => setNewTourneyPrize(e.target.value)}
            className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="text-xs font-bold text-slate-400 block mb-1">Ngày Bắt Đầu (dd/mm/yyyy)</label>
          <DateInputVn
            value={newTourneyStartDate}
            onChange={setNewTourneyStartDate}
            className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
          />
        </div>
        <div>
          <label className="text-xs font-bold text-slate-400 block mb-1">Ngày Kết Thúc (dd/mm/yyyy)</label>
          <DateInputVn
            value={newTourneyEndDate}
            onChange={setNewTourneyEndDate}
            className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="text-xs font-bold text-slate-400 block mb-1">Mô Tả Giải</label>
          <textarea
            rows={2}
            value={newTourneyDesc}
            onChange={(e) => setNewTourneyDesc(e.target.value)}
            placeholder="VD: Thi đấu vòng bảng tính điểm, chọn 2 đội nhất nhì mỗi bảng vào bán kết..."
            className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
          />
        </div>
        <div>
          <label className="text-xs font-bold text-slate-400 block mb-1">Quy Định / Ghi Chú</label>
          <textarea
            rows={2}
            value={newTourneyRules}
            onChange={(e) => setNewTourneyRules(e.target.value)}
            className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
          />
        </div>
      </div>

      <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-800">
        {activeTourneyDetail && (
          <button
            type="button"
            onClick={() => setShowCreateModal(false)}
            className="px-4 py-2 rounded-lg bg-slate-800 text-slate-300 text-xs font-bold hover:bg-slate-700 cursor-pointer"
          >
            Hủy
          </button>
        )}
        <button
          type="submit"
          className="px-5 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
        >
          {savingAction === 'create' ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Đang tạo giải...
            </>
          ) : (
            <>Tạo Giải &amp; Sang Bước 2 →</>
          )}
        </button>
      </div>
      </fieldset>
    </form>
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
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <span className="break-words">{toast.text}</span>
        </div>
      )}

      {/* Top Bar / Tournament Selector & Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-900/90 p-6 rounded-2xl border border-slate-800">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Trophy className="w-6 h-6 text-amber-400" />
            <h1 className="text-2xl font-extrabold text-white">
              {isClubAdmin ? 'Quản Lý Giải Đấu & Chia Bảng' : 'Giải Đấu & Bảng Xếp Hạng'}
            </h1>
            {!isClubAdmin && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-[10px] font-bold text-slate-300 uppercase tracking-wider">
                <Eye className="w-3 h-3" />
                Chỉ xem
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400">
            {isClubAdmin
              ? 'Tổ chức các giải nội bộ và mở rộng, phân bảng đấu, cập nhật kết quả và vinh danh nhà vô địch'
              : 'Theo dõi bảng đấu, lịch thi đấu, kết quả và bục vinh danh của CLB. Chỉ Admin CLB mới có quyền cập nhật.'}
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <select
            value={selectedTourneyId || ''}
            onChange={(e) => {
              const id = Number(e.target.value);
              setSelectedTourneyId(id);
              setShowCreateModal(false);
              setScheduleMessage(null);
              setWizardStep(1);
              loadDetail(id);
            }}
            className="bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm font-semibold text-white focus:outline-none focus:border-emerald-500 min-w-0"
          >
            {tournaments.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.status === 'completed' ? 'Đã kết thúc' : 'Đang diễn ra'})
              </option>
            ))}
          </select>

          {isClubAdmin && (
            <button
              type="button"
              onClick={() => {
                setShowCreateModal(true);
                setWizardStep(1);
                setScheduleMessage(null);
              }}
              className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm shadow-md shadow-emerald-600/20 transition cursor-pointer shrink-0"
            >
              <Plus className="w-4 h-4" />
              + Tạo Giải Đấu Mới
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <div className="p-12 text-center text-slate-400">Đang tải thông tin giải đấu...</div>
      ) : !activeTourneyDetail ? (
        isClubAdmin && showCreateModal ? (
          createTournamentForm
        ) : (
          <div className="p-12 text-center text-slate-400 bg-slate-900 rounded-2xl border border-slate-800 space-y-3">
            <p>Chưa có giải đấu nào trong CLB này.</p>
            {isClubAdmin && (
              <button
                type="button"
                onClick={() => setShowCreateModal(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Tạo Giải Đấu Đầu Tiên
              </button>
            )}
          </div>
        )
      ) : (
        <div className="space-y-8">
          
          {/* Tournament Overview Card & Podium Banner */}
          <div className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-amber-950/40 via-slate-900 to-emerald-950/40 border border-amber-500/30 p-5 sm:p-8">
            <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-5">
              <div className="space-y-2 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-bold border border-emerald-500/30">
                    {activeTourneyDetail.tournament.sport || 'Cầu lông'}
                  </span>
                  <span className="text-xs px-2.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 font-bold border border-amber-500/30">
                    {formatLabel}
                  </span>
                  <span className="text-xs px-2.5 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 font-bold border border-cyan-500/30">
                    {activeTourneyDetail.tournament.matchType === 'doubles' ? 'Đôi Nam / Nữ' : 'Đơn'}
                  </span>
                  {activeTourneyDetail.tournament.startDate && (
                    <span className="text-xs px-2.5 py-0.5 rounded-full bg-slate-800 text-slate-300 font-bold border border-slate-700">
                      {formatDateVn(activeTourneyDetail.tournament.startDate)}
                      {activeTourneyDetail.tournament.endDate ? ` → ${formatDateVn(activeTourneyDetail.tournament.endDate)}` : ''}
                    </span>
                  )}
                </div>
                <h2 className="text-xl sm:text-2xl font-black text-white">{activeTourneyDetail.tournament.name}</h2>
                <p className="text-sm text-slate-300 max-w-2xl">{activeTourneyDetail.tournament.description}</p>
                <div className="text-xs text-amber-400 font-semibold flex items-center gap-2 pt-1">
                  <Award className="w-4 h-4 shrink-0" />
                  <span>Cơ cấu giải thưởng: {activeTourneyDetail.tournament.prizePool || 'Chưa cập nhật'}</span>
                </div>
              </div>

              {/* Admin-only Tournament Actions */}
              {isClubAdmin && (
                <div className="flex flex-wrap items-center gap-2.5 w-full lg:w-auto">
                  <button
                    type="button"
                    onClick={() => {
                      setShowCreateModal(false);
                      setWizardStep(2);
                    }}
                    className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold border border-slate-700 transition cursor-pointer"
                  >
                    + Thêm Đội/Cặp Đấu
                  </button>
                  <button
                    type="button"
                    onClick={openPodiumModal}
                    className="flex items-center gap-2 px-4 sm:px-5 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-yellow-500 hover:from-amber-400 hover:to-yellow-400 text-slate-950 font-black text-xs sm:text-sm shadow-lg shadow-amber-500/20 transition cursor-pointer"
                  >
                    <Trophy className="w-4 h-4 fill-slate-950" />
                    Cập Nhật Bục Vinh Danh
                  </button>
                </div>
              )}
            </div>

            {/* Vinh Danh Vô Địch - Podium Display */}
            {activeTourneyDetail.tournament.championTeam && activeTourneyDetail.tournament.championTeam !== 'Chờ xác định' && (
              <div className="mt-6 pt-6 border-t border-slate-800/80">
                <div className="flex items-center justify-between mb-4">
                  <div className="text-xs font-bold uppercase tracking-wider text-amber-400 flex items-center gap-2">
                    <Sparkles className="w-4 h-4" />
                    Bục Vinh Danh Nhà Vô Địch (Hall of Fame)
                  </div>
                  <button
                    onClick={triggerChampionCelebration}
                    className="text-xs text-amber-300 hover:text-white flex items-center gap-1 font-semibold cursor-pointer"
                  >
                    🎉 Bắn Pháo Hoa Vinh Danh
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {/* 1st Place - Gold */}
                  <div className="bg-gradient-to-b from-amber-500/20 to-slate-900 border-2 border-amber-400/80 rounded-2xl p-5 text-center relative shadow-xl shadow-amber-500/10">
                    <div className="absolute -top-3 left-1/2 -translate-x-1/2 bg-amber-400 text-slate-950 text-xs font-black px-3 py-0.5 rounded-full shadow">
                      🏆 NHÀ VÔ ĐỊCH
                    </div>
                    <div className="text-3xl my-2">🥇</div>
                    <div className="text-base font-extrabold text-amber-300">
                      {activeTourneyDetail.tournament.championTeam}
                    </div>
                    <div className="text-xs text-slate-400 mt-1">Cúp Vàng & Tiền Thưởng Giải Nhất</div>
                  </div>

                  {/* 2nd Place - Silver */}
                  <div className="bg-gradient-to-b from-slate-400/20 to-slate-900 border border-slate-400/60 rounded-2xl p-5 text-center relative">
                    <div className="absolute -top-3 left-1/2 -translate-x-1/2 bg-slate-300 text-slate-950 text-xs font-black px-3 py-0.5 rounded-full shadow">
                      🥈 Á QUÂN
                    </div>
                    <div className="text-3xl my-2">🥈</div>
                    <div className="text-base font-extrabold text-slate-200">
                      {activeTourneyDetail.tournament.runnerUpTeam || 'Chưa xác định'}
                    </div>
                    <div className="text-xs text-slate-400 mt-1">Huy Chương Bạc Giải Nhì</div>
                  </div>

                  {/* 3rd Place - Bronze */}
                  <div className="bg-gradient-to-b from-orange-600/20 to-slate-900 border border-orange-500/50 rounded-2xl p-5 text-center relative">
                    <div className="absolute -top-3 left-1/2 -translate-x-1/2 bg-amber-700 text-white text-xs font-black px-3 py-0.5 rounded-full shadow">
                      🥉 HẠNG BA
                    </div>
                    <div className="text-3xl my-2">🥉</div>
                    <div className="text-base font-extrabold text-amber-500">
                      {activeTourneyDetail.tournament.thirdPlaceTeam || 'Chưa xác định'}
                    </div>
                    <div className="text-xs text-slate-400 mt-1">Huy Chương Đồng Giải Ba</div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Wizard Steps Navigator */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {wizardSteps.map((item) => {
              const active = wizardStep === item.step;
              return (
                <button
                  key={item.step}
                  type="button"
                  onClick={() => {
                    setWizardStep(item.step);
                    if (item.step !== 1) setShowCreateModal(false);
                  }}
                  className={`text-left rounded-xl border px-4 py-3 transition cursor-pointer ${
                    active
                      ? 'border-emerald-500/70 bg-emerald-950/25'
                      : 'border-slate-800 bg-slate-900/90 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-black shrink-0 ${
                        item.done
                          ? 'bg-emerald-500 text-slate-950'
                          : active
                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/50'
                            : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {item.done ? <CheckCircle2 className="w-4 h-4" /> : item.step}
                    </span>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      Bước {item.step}
                    </span>
                  </div>
                  <div className={`mt-2 text-sm font-extrabold ${active ? 'text-white' : 'text-slate-200'}`}>
                    {item.title}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5">{item.detail}</div>
                </button>
              );
            })}
          </div>

          {wizardStep === 1 && (
            <div className="space-y-4">
              {isClubAdmin && showCreateModal ? (
                createTournamentForm
              ) : (
                <div className="bg-slate-900/90 rounded-2xl border border-slate-800 p-5 sm:p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h3 className="text-lg font-extrabold text-white flex items-center gap-2">
                      <Trophy className="w-5 h-5 text-amber-400" />
                      Thông Tin Giải Đấu
                    </h3>
                    {isClubAdmin && (
                      <button
                        type="button"
                        onClick={() => setShowCreateModal(true)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-emerald-400 transition cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Tạo Giải Mới
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                    {[
                      ['Bộ môn', activeTourneyDetail.tournament.sport || 'Cầu lông'],
                      ['Thể thức', formatLabel],
                      ['Hình thức', activeTourneyDetail.tournament.matchType === 'doubles' ? 'Đôi (2-2)' : 'Đơn (1-1)'],
                      ['Số bảng đấu', `${activeTourneyDetail.groups.length} bảng`],
                      [
                        'Thời gian',
                        activeTourneyDetail.tournament.startDate
                          ? `${formatDateVn(activeTourneyDetail.tournament.startDate)}${activeTourneyDetail.tournament.endDate ? ` → ${formatDateVn(activeTourneyDetail.tournament.endDate)}` : ''}`
                          : 'Chưa cập nhật',
                      ],
                      ['Cơ cấu thưởng', activeTourneyDetail.tournament.prizePool || 'Chưa cập nhật'],
                    ].map(([label, value]) => (
                      <div key={label} className="rounded-xl bg-slate-950/70 border border-slate-800 px-3.5 py-2.5">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{label}</div>
                        <div className="mt-1 font-semibold text-slate-100 break-words">{value}</div>
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="rounded-xl bg-slate-950/70 border border-slate-800 px-3.5 py-2.5">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Mô tả</div>
                      <div className="mt-1 text-slate-300 whitespace-pre-wrap">
                        {activeTourneyDetail.tournament.description || 'Chưa cập nhật'}
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-950/70 border border-slate-800 px-3.5 py-2.5">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Quy định / Ghi chú</div>
                      <div className="mt-1 text-slate-300 whitespace-pre-wrap">
                        {activeTourneyDetail.tournament.rulesNote || 'Chưa cập nhật'}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {wizardStep === 2 && (
            <div className="space-y-4">
              {isClubAdmin && (
                <form
                  onSubmit={handleAddTeam}
                  noValidate
                  className="bg-slate-900/90 rounded-2xl border border-slate-800 p-5 sm:p-6 space-y-4"
                >
                  <fieldset disabled={savingAction !== null} className="space-y-4">
                  <h3 className="text-lg font-extrabold text-white flex items-center gap-2">
                    <Users className="w-5 h-5 text-emerald-400" />
                    Thêm Đội / Cặp Đấu
                  </h3>

                  {teamFormError && (
                    <p className="text-xs font-semibold text-rose-400 flex items-start gap-1.5">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{teamFormError}</span>
                    </p>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-bold text-slate-400 block mb-1">Tên Đội / Cặp Đấu *</label>
                      <input
                        type="text"
                        value={teamName}
                        onChange={(e) => { setTeamName(e.target.value); setTeamFormError(null); }}
                        placeholder="VD: Cặp Song Sát Hùng - Quân"
                        className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-400 block mb-1">
                        Phân Bảng Đấu{activeTourneyDetail.groups.length > 0 ? ' *' : ''}
                      </label>
                      <select
                        value={teamGroupId}
                        onChange={(e) => setTeamGroupId(e.target.value)}
                        className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                      >
                        <option value="">-- Chưa xếp bảng --</option>
                        {activeTourneyDetail.groups.map((g) => (
                          <option key={g.id} value={g.id}>{g.name}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-bold text-slate-400 block mb-1">Thành Viên 1</label>
                      <select
                        value={player1Id}
                        onChange={(e) => { setPlayer1Id(e.target.value); setPlayer1GuestName(''); setTeamFormError(null); }}
                        className="w-full bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                      >
                        <option value="">-- Không chọn --</option>
                        <option value={GUEST_PLAYER}>Khách ngoài CLB (nhập tay)</option>
                        {members.map((m) => (
                          <option key={m.id} value={m.id}>{m.name}</option>
                        ))}
                      </select>
                      {player1Id === GUEST_PLAYER && (
                        <input
                          type="text"
                          value={player1GuestName}
                          onChange={(e) => { setPlayer1GuestName(e.target.value); setTeamFormError(null); }}
                          placeholder="Nhập tên VĐV khách"
                          className="mt-2 w-full bg-slate-800 border border-amber-500/60 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-400"
                        />
                      )}
                    </div>
                    {activeTourneyDetail.tournament.matchType === 'doubles' && (
                      <div>
                        <label className="text-xs font-bold text-slate-400 block mb-1">Thành Viên 2</label>
                        <select
                          value={player2Id}
                          onChange={(e) => { setPlayer2Id(e.target.value); setPlayer2GuestName(''); setTeamFormError(null); }}
                          className="w-full bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                        >
                          <option value="">-- Không chọn --</option>
                          <option value={GUEST_PLAYER}>Khách ngoài CLB (nhập tay)</option>
                          {members.map((m) => (
                            <option key={m.id} value={m.id}>{m.name}</option>
                          ))}
                        </select>
                        {player2Id === GUEST_PLAYER && (
                          <input
                            type="text"
                            value={player2GuestName}
                            onChange={(e) => { setPlayer2GuestName(e.target.value); setTeamFormError(null); }}
                            placeholder="Nhập tên VĐV khách"
                            className="mt-2 w-full bg-slate-800 border border-amber-500/60 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-400"
                          />
                        )}
                      </div>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500">
                    VĐV khách ngoài CLB không được tính vào thống kê/leaderboard của CLB.
                  </p>

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                    >
                      {savingAction === 'team' ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          Đang thêm...
                        </>
                      ) : (
                        '+ Thêm Đội Vào Bảng'
                      )}
                    </button>
                  </div>
                  </fieldset>
                </form>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {activeTourneyDetail.groups.map((group) => {
                  const groupTeams = activeTourneyDetail.teams.filter((t) => t.groupId === group.id);
                  return (
                    <div key={group.id} className="bg-slate-900/90 rounded-2xl border border-slate-800 overflow-hidden">
                      <div className="bg-slate-800/80 px-4 py-2.5 border-b border-slate-700/80 flex items-center justify-between">
                        <span className="font-extrabold text-white text-sm flex items-center gap-2">
                          <span className="w-2 h-2 rounded-full bg-emerald-400" />
                          {group.name}
                        </span>
                        <span className="text-xs text-slate-400">{groupTeams.length} đội</span>
                      </div>
                      {groupTeams.length === 0 ? (
                        <div className="px-4 py-5 text-center text-xs text-slate-500">Chưa có đội trong bảng này.</div>
                      ) : (
                        <ul className="divide-y divide-slate-800/80">
                          {groupTeams.map((team) => {
                            const player1 = members.find((m) => m.id === team.player1Id)?.name || team.player1Name;
                            const player2 = members.find((m) => m.id === team.player2Id)?.name || team.player2Name;
                            return (
                              <li key={team.id} className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
                                <span className="font-semibold text-slate-100 truncate">{team.name}</span>
                                <span className="text-slate-500 shrink-0 truncate max-w-[50%] text-right">
                                  {[player1, player2].filter(Boolean).join(' & ') || '—'}
                                </span>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  );
                })}

                {activeTourneyDetail.teams.filter((t) => !t.groupId).length > 0 && (
                  <div className="bg-slate-900/90 rounded-2xl border border-slate-800 overflow-hidden">
                    <div className="bg-slate-800/80 px-4 py-2.5 border-b border-slate-700/80 flex items-center justify-between">
                      <span className="font-extrabold text-white text-sm flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full bg-amber-400" />
                        Chưa phân bảng
                      </span>
                      <span className="text-xs text-slate-400">
                        {activeTourneyDetail.teams.filter((t) => !t.groupId).length} đội
                      </span>
                    </div>
                    <ul className="divide-y divide-slate-800/80">
                      {activeTourneyDetail.teams.filter((t) => !t.groupId).map((team) => (
                        <li key={team.id} className="px-4 py-2.5 text-xs font-semibold text-slate-100 truncate">
                          {team.name}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setWizardStep(3)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-emerald-400 transition cursor-pointer"
                >
                  Tiếp: Xếp Lịch Thi Đấu →
                </button>
              </div>
            </div>
          )}

          {wizardStep === 3 && (
            <>
              {isClubAdmin && (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="rounded-2xl border border-emerald-500/30 bg-emerald-950/20 p-5 space-y-2">
                      <h3 className="text-base font-extrabold text-white flex items-center gap-2">
                        <Sparkles className="w-5 h-5 text-emerald-400" />
                        Hệ Thống Xếp Trận
                      </h3>
                      <p className="text-xs text-slate-400">
                        Tự xếp trận theo thể thức, số đội và số bảng: vòng bảng đá vòng tròn, loại trực tiếp ghép cặp theo nhánh và hiển thị ngay trên sơ đồ.
                      </p>
                      <button
                        type="button"
                        onClick={handleAutoSchedule}
                        disabled={scheduling || activeTourneyDetail.teams.length < 2}
                        className="w-full mt-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-black transition cursor-pointer"
                      >
                        {scheduling ? 'Đang xếp trận...' : 'Xếp Trận Tự Động'}
                      </button>
                    </div>

                    <div className="rounded-2xl border border-slate-700 bg-slate-900/90 p-5 space-y-2">
                      <h3 className="text-base font-extrabold text-white flex items-center gap-2">
                        <Edit3 className="w-5 h-5 text-amber-400" />
                        Tự Tạo Trận
                      </h3>
                      <p className="text-xs text-slate-400">
                        Chủ động chọn vòng đấu, bảng và cặp đội đối đầu. Phù hợp khi cần xếp tay trận bán kết, chung kết hoặc trận bù.
                      </p>
                      <button
                        type="button"
                        onClick={openManualMatch}
                        disabled={activeTourneyDetail.teams.length < 2}
                        className="w-full mt-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 disabled:cursor-not-allowed border border-slate-700 text-emerald-400 text-xs font-black transition cursor-pointer"
                      >
                        + Tạo Trận Thủ Công
                      </button>
                    </div>
                  </div>

                  {scheduleMessage && (
                    <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-xs font-semibold text-emerald-300">
                      {scheduleMessage}
                    </div>
                  )}
                </div>
              )}

          {/* Visual Knockout Bracket & Stage Progress */}
          <KnockoutBracket
            tournament={activeTourneyDetail.tournament}
            groups={activeTourneyDetail.groups}
            teams={activeTourneyDetail.teams}
            matches={activeTourneyDetail.matches}
            isClubAdmin={isClubAdmin}
            onRecordMatch={openRecordMatchModal}
            onCreateMatch={openCreateBracketMatchModal}
          />

          {/* Group Stages & Standings Tables */}
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <h3 className="text-xl font-extrabold text-white flex items-center gap-2">
                <Users className="w-5 h-5 text-emerald-400" />
                Bảng Xếp Hạng Các Bảng Đấu (Group Stage Standings)
              </h3>
              <span className="inline-flex items-center gap-1.5 self-start sm:self-auto px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-[11px] font-semibold text-slate-300">
                <Trophy className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                Thắng 3 điểm — Thua 1 điểm — Chỉ tính trận vòng bảng
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {activeTourneyDetail.groups.map((group) => {
                const groupTeams = activeTourneyDetail.teams.filter(t => t.groupId === group.id);

                return (
                  <div key={group.id} className="bg-slate-900/90 rounded-2xl border border-slate-800 overflow-hidden shadow-xl">
                    <div className="bg-slate-800/80 px-5 py-3 border-b border-slate-700/80 flex items-center justify-between">
                      <span className="font-extrabold text-white text-base flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-emerald-400"></span>
                        {group.name}
                      </span>
                      <span className="text-xs text-slate-400">
                        {groupTeams.length} đội tham gia
                      </span>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-900 text-slate-400 font-bold uppercase tracking-wider text-[11px] border-b border-slate-800">
                          <tr>
                            <th className="py-2.5 px-2.5 text-center">Hạng</th>
                            <th className="py-2.5 px-2.5">Cặp Đấu / Đội</th>
                            <th className="py-2.5 px-2 text-center">Trận</th>
                            <th className="py-2.5 px-2 text-center text-emerald-400">T</th>
                            <th className="py-2.5 px-2 text-center text-rose-400">B</th>
                            <th className="py-2.5 px-2.5 text-center text-amber-400 font-extrabold">Điểm</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/80">
                          {groupTeams.length === 0 ? (
                            <tr>
                              <td colSpan={6} className="py-6 text-center text-slate-500">
                                Chưa có đội nào trong bảng này.
                              </td>
                            </tr>
                          ) : (
                            groupTeams.map((team, idx) => (
                              <tr key={team.id} className="hover:bg-slate-800/40 transition">
                                <td className="py-3 px-2.5 text-center font-bold">
                                  {idx === 0 ? (
                                    <span className="w-6 h-6 rounded-full bg-amber-500/20 text-amber-400 inline-flex items-center justify-center font-black">
                                      1
                                    </span>
                                  ) : idx === 1 ? (
                                    <span className="w-6 h-6 rounded-full bg-slate-400/20 text-slate-300 inline-flex items-center justify-center font-black">
                                      2
                                    </span>
                                  ) : (
                                    <span className="text-slate-500">{idx + 1}</span>
                                  )}
                                </td>
                                <td className="py-3 px-2.5 font-semibold text-slate-100">
                                  {team.name}
                                </td>
                                <td className="py-3 px-2 text-center text-slate-300">{team.matchesPlayed}</td>
                                <td className="py-3 px-2 text-center font-bold text-emerald-400">{team.matchesWon}</td>
                                <td className="py-3 px-2 text-center font-bold text-rose-400">{team.matchesLost}</td>
                                <td className="py-3 px-2.5 text-center font-black text-amber-400 text-sm">
                                  {team.points}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Tournament Matches Schedule & Quick Result Updater */}
          <div className="bg-slate-900/90 rounded-2xl border border-slate-800 p-6 shadow-xl space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-xl font-extrabold text-white flex items-center gap-2">
                <Calendar className="w-5 h-5 text-amber-400" />
                Lịch Thi Đấu & Kết Quả Giải Đấu
              </h3>
              <div className="flex items-center gap-3">
                <span className="text-xs text-slate-400 font-mono tabular-nums">
                  {activeTourneyDetail.matches.length} trận đấu
                </span>
                {isClubAdmin && (
                  <button
                    type="button"
                    onClick={() =>
                      openCreateBracketMatchModal({
                        stage: 'group',
                        roundName: 'Vòng Bảng',
                        orderIndex: activeTourneyDetail.matches.length + 1,
                      })
                    }
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-emerald-400 transition cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Xếp Cặp Trận</span>
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {activeTourneyDetail.matches.map((m) => {
                const team1 = activeTourneyDetail.teams.find(t => t.id === m.team1Id);
                const team2 = activeTourneyDetail.teams.find(t => t.id === m.team2Id);
                const isCompleted = m.status === 'completed';

                return (
                  <div
                    key={m.id}
                    className="p-4 rounded-xl bg-slate-900 border border-slate-800 hover:border-slate-700 transition space-y-3"
                  >
                    <div className="flex items-center justify-between text-xs text-slate-400">
                      <span className="font-bold text-emerald-400">{m.roundName}</span>
                      <div className="flex items-center gap-2">
                        {m.scheduledAt && <span className="text-slate-400 font-mono">{m.scheduledAt}</span>}
                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          isCompleted ? 'bg-emerald-500/20 text-emerald-400' : 'bg-amber-500/20 text-amber-400'
                        }`}>
                          {isCompleted ? 'Đã có kết quả' : 'Chưa đấu'}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-3">
                      <div className="space-y-1 flex-1 min-w-0">
                        <div className={`font-semibold text-sm truncate ${m.winnerTeamId === m.team1Id ? 'text-emerald-400 font-bold' : 'text-slate-200'}`}>
                          {team1 ? team1.name : 'Đội 1'}
                        </div>
                        <div className={`font-semibold text-sm truncate ${m.winnerTeamId === m.team2Id ? 'text-emerald-400 font-bold' : 'text-slate-200'}`}>
                          {team2 ? team2.name : 'Đội 2'}
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        {isCompleted ? (
                          <div className="bg-slate-800 px-3 py-1.5 rounded-lg border border-slate-700 font-mono font-bold text-sm text-white">
                            {m.score}
                          </div>
                        ) : isClubAdmin ? (
                          <button
                            type="button"
                            onClick={() => openRecordMatchModal(m)}
                            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition cursor-pointer"
                          >
                            Nhập Kết Quả
                          </button>
                        ) : (
                          <span className="text-xs text-slate-500 font-semibold">Chờ đấu</span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
            </>
          )}
        </div>
      )}

      {/* MODAL 3: Update Tournament Match Score */}
      {recordingMatch && activeTourneyDetail && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl">
            <h3 className="text-lg font-bold text-white flex items-center gap-2">
              <Flame className="w-5 h-5 text-amber-400" />
              Cập Nhật Tỉ Số Trận Đấu
            </h3>

            <form onSubmit={handleUpdateMatchScore} noValidate className="space-y-4">
              <fieldset disabled={savingAction !== null} className="space-y-4">
              {scoreFormError && (
                <p className="text-xs font-semibold text-rose-400 flex items-start gap-1.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{scoreFormError}</span>
                </p>
              )}
              <div>
                <label className="text-xs font-bold text-slate-400 block mb-1">Chọn Đội Thắng</label>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setMatchWinnerTeamId(recordingMatch.team1Id || null)}
                    className={`py-3 px-3 rounded-xl font-bold text-xs border transition ${
                      matchWinnerTeamId === recordingMatch.team1Id
                        ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500'
                        : 'bg-slate-800 text-slate-400 border-slate-700'
                    }`}
                  >
                    {activeTourneyDetail.teams.find(t => t.id === recordingMatch.team1Id)?.name || 'Đội 1'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setMatchWinnerTeamId(recordingMatch.team2Id || null)}
                    className={`py-3 px-3 rounded-xl font-bold text-xs border transition ${
                      matchWinnerTeamId === recordingMatch.team2Id
                        ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500'
                        : 'bg-slate-800 text-slate-400 border-slate-700'
                    }`}
                  >
                    {activeTourneyDetail.teams.find(t => t.id === recordingMatch.team2Id)?.name || 'Đội 2'}
                  </button>
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-400 block mb-1.5">
                  Tỉ số trận (1 ván quyết định thắng thua)
                </label>
                <div className="grid grid-cols-5 items-center gap-2">
                  <input
                    type="number"
                    inputMode="numeric"
                    value={scoreTeam1}
                    placeholder="21"
                    onChange={(e) => {
                      const val = e.target.value === '' ? '' : Number(e.target.value);
                      setScoreTeam1(val);
                      setScoreFormError(null);
                      if (val !== '' && scoreTeam2 !== '') {
                        if (val > scoreTeam2) setMatchWinnerTeamId(recordingMatch.team1Id || null);
                        else if (scoreTeam2 > val) setMatchWinnerTeamId(recordingMatch.team2Id || null);
                      }
                    }}
                    className="col-span-2 bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-center font-mono font-bold text-lg text-white focus:outline-none focus:border-emerald-500"
                  />
                  <span className="text-center font-black text-slate-500">-</span>
                  <input
                    type="number"
                    inputMode="numeric"
                    value={scoreTeam2}
                    placeholder="18"
                    onChange={(e) => {
                      const val = e.target.value === '' ? '' : Number(e.target.value);
                      setScoreTeam2(val);
                      setScoreFormError(null);
                      if (scoreTeam1 !== '' && val !== '') {
                        if (scoreTeam1 > val) setMatchWinnerTeamId(recordingMatch.team1Id || null);
                        else if (val > scoreTeam1) setMatchWinnerTeamId(recordingMatch.team2Id || null);
                      }
                    }}
                    className="col-span-2 bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-center font-mono font-bold text-lg text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => { setRecordingMatch(null); setScoreFormError(null); }}
                  className="px-4 py-2 rounded-lg bg-slate-800 text-slate-300 text-xs font-bold hover:bg-slate-700 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                >
                  {savingAction === 'score' ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Đang lưu...
                    </>
                  ) : (
                    'Cập Nhật Bảng Xếp Hạng'
                  )}
                </button>
              </div>
              </fieldset>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 4: Podium Honor Setup */}
      {showPodiumModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl">
            <h3 className="text-xl font-bold text-amber-400 flex items-center gap-2">
              <Trophy className="w-5 h-5" />
              Thiết Lập Bục Vinh Danh Vô Địch
            </h3>

            <form onSubmit={handleSavePodium} noValidate className="space-y-4">
              <fieldset disabled={savingAction !== null} className="space-y-4">
              {podiumFormError && (
                <p className="text-xs font-semibold text-rose-400 flex items-start gap-1.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{podiumFormError}</span>
                </p>
              )}
              <div>
                <label className="text-xs font-bold text-amber-300 block mb-1">🥇 Đội Vô Địch (Hạng 1)</label>
                <input
                  type="text"
                  value={champName}
                  onChange={(e) => { setChampName(e.target.value); setPodiumFormError(null); }}
                  placeholder="VD: Cặp Hùng & Quân"
                  className="w-full bg-slate-800 border border-amber-500/50 rounded-lg px-3 py-2 text-sm text-amber-300 font-bold focus:outline-none"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-300 block mb-1">🥈 Đội Á Quân (Hạng 2)</label>
                <input
                  type="text"
                  value={runnerUpName}
                  onChange={(e) => setRunnerUpName(e.target.value)}
                  placeholder="VD: Cặp Nam & Bảo"
                  className="w-full bg-slate-800 border border-slate-600 rounded-lg px-3 py-2 text-sm text-slate-200 focus:outline-none"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-amber-600 block mb-1">🥉 Hạng Ba</label>
                <input
                  type="text"
                  value={thirdPlaceName}
                  onChange={(e) => setThirdPlaceName(e.target.value)}
                  placeholder="VD: Cặp Nghĩa & Trang"
                  className="w-full bg-slate-800 border border-slate-600 rounded-lg px-3 py-2 text-sm text-slate-200 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-3">
                <button
                  type="button"
                  onClick={() => { setShowPodiumModal(false); setPodiumFormError(null); }}
                  className="px-4 py-2 rounded-lg bg-slate-800 text-slate-300 text-xs font-bold hover:bg-slate-700 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-lg bg-gradient-to-r from-amber-500 to-yellow-500 text-slate-950 text-xs font-black transition cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                >
                  {savingAction === 'podium' ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Đang lưu...
                    </>
                  ) : (
                    <>Vinh Danh &amp; Bắn Pháo Hoa 🎉</>
                  )}
                </button>
              </div>
              </fieldset>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 5: Add Knockout / Tournament Match */}
      {showAddMatchModal && activeTourneyDetail && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-lg font-bold text-white flex items-center gap-2">
                <Trophy className="w-5 h-5 text-emerald-400" />
                Xếp Cặp Trận Đấu Giải
              </h3>
              <button
                type="button"
                onClick={() => setShowAddMatchModal(false)}
                className="p-1 text-slate-400 hover:text-white rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {matchFormError && (
              <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs font-semibold">
                {matchFormError}
              </div>
            )}

            <form onSubmit={handleAddTournamentMatch} noValidate className="space-y-4">
              <fieldset disabled={savingAction !== null} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-400 block mb-1">Vòng Đấu</label>
                  <select
                    value={newMatchStage}
                    onChange={(e) => setNewMatchStage(e.target.value as KnockoutMatchDraft['stage'])}
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="quarter_final">Tứ Kết</option>
                    <option value="semi_final">Bán Kết</option>
                    <option value="final">Chung Kết</option>
                    <option value="third_place">Tranh Hạng Ba</option>
                    <option value="group">Vòng Bảng</option>
                  </select>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-400 block mb-1">Tên Trận Hiển Thị</label>
                  <input
                    type="text"
                    value={newMatchRoundName}
                    onChange={(e) => setNewMatchRoundName(e.target.value)}
                    placeholder="VD: Bán Kết 1"
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              {newMatchStage === 'group' && (
                <div>
                  <label className="text-xs font-bold text-slate-400 block mb-1">Bảng Đấu</label>
                  <select
                    value={newMatchGroupId}
                    onChange={(e) => setNewMatchGroupId(e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="">-- Chọn bảng --</option>
                    {activeTourneyDetail.groups.map((g) => (
                      <option key={g.id} value={g.id}>{g.name}</option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-400 block mb-1">Đội / Cặp 1</label>
                  <select
                    value={newMatchTeam1Id}
                    onChange={(e) => setNewMatchTeam1Id(e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="">-- Chọn đội 1 --</option>
                    {activeTourneyDetail.teams.map((t) => (
                      <option key={t.id} value={t.id}>{t.name}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-400 block mb-1">Đội / Cặp 2</label>
                  <select
                    value={newMatchTeam2Id}
                    onChange={(e) => setNewMatchTeam2Id(e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="">-- Chọn đội 2 --</option>
                    {activeTourneyDetail.teams.map((t) => (
                      <option key={t.id} value={t.id}>{t.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-400 block mb-1">Giờ Thi Đấu (Tùy chọn)</label>
                <input
                  type="text"
                  value={newMatchScheduledAt}
                  onChange={(e) => setNewMatchScheduledAt(e.target.value)}
                  placeholder="VD: 19:30 Thứ Bảy"
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddMatchModal(false)}
                  className="px-4 py-2 rounded-lg bg-slate-800 text-slate-300 text-xs font-bold hover:bg-slate-700 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                >
                  {savingAction === 'match' ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Đang lưu...
                    </>
                  ) : (
                    'Lưu Cặp Đấu'
                  )}
                </button>
              </div>
              </fieldset>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
