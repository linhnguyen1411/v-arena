import { Club, Member, Match, Tournament, TournamentGroup, TournamentTeam, TournamentMatch, FundReport, Transaction, SuperOverview, SuperClubRow } from '../types/index.ts';

const API_BASE = '/api';

async function parseError(res: Response, fallback: string): Promise<never> {
  try {
    const data = await res.json();
    throw new Error(data.error || fallback);
  } catch (e: any) {
    if (e instanceof Error && e.message !== fallback && !e.message.includes('JSON')) {
      throw e;
    }
    throw new Error(fallback);
  }
}

async function superRequest<T>(path: string, token: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API_BASE}/super${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'x-super-token': token,
      ...(options.headers || {}),
    },
  });
  if (!res.ok) {
    let message = 'Không thể thực hiện thao tác Super Admin';
    try {
      const data = await res.json();
      if (data?.error) message = data.error;
    } catch {
      // Ignore invalid error body
    }
    const error = new Error(message) as Error & { status?: number };
    error.status = res.status;
    throw error;
  }
  return res.json();
}

export const api = {
  // Clubs
  getClubs: async (): Promise<Club[]> => {
    const res = await fetch(`${API_BASE}/clubs`);
    if (!res.ok) await parseError(res, 'Không thể tải danh sách CLB');
    return res.json();
  },

  getClubBySlug: async (slug: string): Promise<Club> => {
    const res = await fetch(`${API_BASE}/clubs/slug/${encodeURIComponent(slug)}`);
    if (!res.ok) await parseError(res, 'Không tìm thấy CLB');
    return res.json();
  },

  createClub: async (
    clubData: {
      name: string;
      slug?: string;
      adminUsername: string;
      adminPassword: string;
      viewPassword?: string;
      phone: string;
      description?: string;
      location?: string;
      defaultLossFeePerPlayer?: number;
      currency?: string;
    },
    token?: string
  ): Promise<{ club: Club; adminToken: string }> => {
    const res = await fetch(`${API_BASE}/clubs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(clubData),
    });
    if (!res.ok) await parseError(res, 'Không thể tạo CLB mới');
    return res.json();
  },

  loginAnyClubAdmin: async (
    username: string,
    password: string
  ): Promise<{
    club?: Club;
    adminToken?: string;
    multiple?: boolean;
    matches?: Array<{ club: Club; adminToken: string }>;
  }> => {
    const res = await fetch(`${API_BASE}/clubs/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    if (!res.ok) await parseError(res, 'ID đăng nhập hoặc mật khẩu Admin không đúng');
    return res.json();
  },

  loginClubAdmin: async (
    clubId: number,
    username: string,
    password: string
  ): Promise<{ club: Club; adminToken: string }> => {
    const res = await fetch(`${API_BASE}/clubs/${clubId}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    if (!res.ok) await parseError(res, 'ID đăng nhập hoặc mật khẩu không đúng');
    return res.json();
  },

  verifyClubViewBySlug: async (
    slug: string,
    password: string
  ): Promise<{ success: boolean; club: Club; viewToken: string }> => {
    const res = await fetch(`${API_BASE}/clubs/verify-view`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug, password }),
    });
    if (!res.ok) await parseError(res, 'Đường dẫn hoặc mật khẩu CLB không đúng');
    return res.json();
  },

  verifyClubViewPassword: async (
    clubId: number,
    password: string
  ): Promise<{ success: boolean; viewToken: string }> => {
    const res = await fetch(`${API_BASE}/clubs/${clubId}/verify-view`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    if (!res.ok) await parseError(res, 'Mật khẩu câu lạc bộ không đúng');
    return res.json();
  },

  updateClub: async (id: number, clubData: Partial<Club> & { viewPassword?: string }, token?: string): Promise<Club> => {
    const res = await fetch(`${API_BASE}/clubs/${id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(clubData),
    });
    if (!res.ok) await parseError(res, 'Không thể cập nhật CLB');
    return res.json();
  },

  // Members
  getMembers: async (clubId: number): Promise<Member[]> => {
    const res = await fetch(`${API_BASE}/clubs/${clubId}/members`);
    if (!res.ok) await parseError(res, 'Không thể tải thành viên');
    return res.json();
  },

  createMember: async (clubId: number, memberData: Partial<Member>, token?: string): Promise<Member> => {
    const res = await fetch(`${API_BASE}/clubs/${clubId}/members`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(memberData),
    });
    if (!res.ok) await parseError(res, 'Không thể thêm thành viên');
    return res.json();
  },

  updateMember: async (clubId: number, memberId: number, memberData: Partial<Member>, token?: string): Promise<Member> => {
    const res = await fetch(`${API_BASE}/clubs/${clubId}/members/${memberId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(memberData),
    });
    if (!res.ok) await parseError(res, 'Không thể cập nhật thành viên');
    return res.json();
  },

  // Matches
  getMatches: async (clubId: number): Promise<Match[]> => {
    const res = await fetch(`${API_BASE}/clubs/${clubId}/matches`);
    if (!res.ok) await parseError(res, 'Không thể tải lịch sử trận đấu');
    return res.json();
  },

  createMatch: async (clubId: number, matchData: any, token?: string): Promise<Match> => {
    const res = await fetch(`${API_BASE}/clubs/${clubId}/matches`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(matchData),
    });
    if (!res.ok) await parseError(res, 'Không thể ghi nhận trận đấu');
    return res.json();
  },

  deleteMatch: async (clubId: number, matchId: number, token?: string): Promise<void> => {
    const res = await fetch(`${API_BASE}/clubs/${clubId}/matches/${matchId}`, {
      method: 'DELETE',
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });
    if (!res.ok) await parseError(res, 'Chỉ Admin mới có quyền xóa trận đấu');
  },

  // Fund & Reports
  getFundReport: async (clubId: number): Promise<FundReport> => {
    const res = await fetch(`${API_BASE}/clubs/${clubId}/fund-report`);
    if (!res.ok) await parseError(res, 'Không thể tải báo cáo quỹ');
    return res.json();
  },

  createTransaction: async (clubId: number, txData: Partial<Transaction>, token?: string): Promise<Transaction> => {
    const res = await fetch(`${API_BASE}/clubs/${clubId}/transactions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(txData),
    });
    if (!res.ok) await parseError(res, 'Chỉ Admin mới có quyền thêm bút toán quỹ');
    return res.json();
  },

  deleteTransaction: async (clubId: number, txId: number, token?: string): Promise<void> => {
    const res = await fetch(`${API_BASE}/clubs/${clubId}/transactions/${txId}`, {
      method: 'DELETE',
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });
    if (!res.ok) await parseError(res, 'Chỉ Admin mới có quyền xóa giao dịch');
  },

  // Tournaments
  getTournaments: async (clubId: number): Promise<Tournament[]> => {
    const res = await fetch(`${API_BASE}/clubs/${clubId}/tournaments`);
    if (!res.ok) await parseError(res, 'Không thể tải danh sách giải đấu');
    return res.json();
  },

  getTournamentDetail: async (tournamentId: number): Promise<{
    tournament: Tournament;
    groups: TournamentGroup[];
    teams: TournamentTeam[];
    matches: TournamentMatch[];
  }> => {
    const res = await fetch(`${API_BASE}/tournaments/${tournamentId}`);
    if (!res.ok) await parseError(res, 'Không thể tải chi tiết giải đấu');
    return res.json();
  },

  createTournament: async (clubId: number, tourneyData: any, token?: string): Promise<Tournament> => {
    const res = await fetch(`${API_BASE}/clubs/${clubId}/tournaments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(tourneyData),
    });
    if (!res.ok) await parseError(res, 'Chỉ Admin mới có quyền tạo giải đấu');
    return res.json();
  },

  addTournamentTeam: async (tournamentId: number, teamData: any, token?: string): Promise<TournamentTeam> => {
    const res = await fetch(`${API_BASE}/tournaments/${tournamentId}/teams`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(teamData),
    });
    if (!res.ok) await parseError(res, 'Không thể thêm đội');
    return res.json();
  },

  addTournamentMatch: async (tournamentId: number, matchData: any, token?: string): Promise<TournamentMatch> => {
    const res = await fetch(`${API_BASE}/tournaments/${tournamentId}/matches`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(matchData),
    });
    if (!res.ok) await parseError(res, 'Không thể tạo trận giải đấu');
    return res.json();
  },

  autoScheduleTournament: async (
    tournamentId: number,
    token?: string
  ): Promise<{ created: number; message: string }> => {
    const res = await fetch(`${API_BASE}/tournaments/${tournamentId}/auto-schedule`, {
      method: 'POST',
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });
    if (!res.ok) await parseError(res, 'Không thể xếp trận tự động');
    return res.json();
  },

  updateTournamentMatchScore: async (tournamentId: number, matchId: number, scoreData: any, token?: string): Promise<TournamentMatch> => {
    const res = await fetch(`${API_BASE}/tournaments/${tournamentId}/matches/${matchId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(scoreData),
    });
    if (!res.ok) await parseError(res, 'Không thể cập nhật tỉ số');
    return res.json();
  },

  updateTournamentPodium: async (tournamentId: number, podiumData: any, token?: string): Promise<Tournament> => {
    const res = await fetch(`${API_BASE}/tournaments/${tournamentId}/podium`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(podiumData),
    });
    if (!res.ok) await parseError(res, 'Không thể vinh danh bục vô địch');
    return res.json();
  },

  // Super Admin
  superLogin: async (username: string, password: string): Promise<{ username: string; superToken: string }> => {
    const res = await fetch(`${API_BASE}/super/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    if (!res.ok) await parseError(res, 'Tài khoản hoặc mật khẩu Super Admin không đúng');
    return res.json();
  },

  superMe: async (token: string): Promise<{ username: string; createdAt: string }> => {
    return superRequest('/me', token);
  },

  superOverview: async (token: string): Promise<SuperOverview> => {
    return superRequest('/overview', token);
  },

  superListClubs: async (token: string): Promise<SuperClubRow[]> => {
    return superRequest('/clubs', token);
  },

  superCreateClub: async (token: string, clubData: Record<string, unknown>): Promise<Club> => {
    return superRequest('/clubs', token, {
      method: 'POST',
      body: JSON.stringify(clubData),
    });
  },

  superUpdateClubCredentials: async (
    token: string,
    clubId: number,
    data: { adminUsername?: string; adminPassword?: string; viewPassword?: string }
  ): Promise<Club> => {
    return superRequest(`/clubs/${clubId}/credentials`, token, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  },

  superDeleteClub: async (token: string, clubId: number): Promise<{ success: boolean; message: string }> => {
    return superRequest(`/clubs/${clubId}`, token, { method: 'DELETE' });
  },

  superImpersonate: async (token: string, clubId: number): Promise<{ club: Club; adminToken: string }> => {
    return superRequest(`/clubs/${clubId}/impersonate`, token, { method: 'POST' });
  },

  superChangePassword: async (
    token: string,
    currentPassword: string,
    newPassword: string
  ): Promise<{ success: boolean; message: string }> => {
    return superRequest('/password', token, {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    });
  },

  // Auth sync
  syncAuthUser: async (user: { uid: string; email: string; displayName?: string }, token?: string) => {
    const res = await fetch(`${API_BASE}/auth/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(user),
    });
    if (!res.ok) await parseError(res, 'Không thể đồng bộ người dùng');
    return res.json();
  },
};
