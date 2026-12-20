import {
  Club,
  Member,
  Match,
  MatchListOut,
  Tournament,
  TournamentGroup,
  TournamentTeam,
  TournamentMatch,
  FundReport,
  Transaction,
  SuperOverview,
  SuperClubRow,
  PublicStats,
  PublicConfig,
  JoinTokenCreated,
  JoinTokenRow,
  JoinTokenVerifyResult,
  ImportPreview,
  ImportSaveGroupInput,
  ImportSaveResult,
  AuditLogRow,
} from '../types/index.ts';

const API_BASE = '/api';

function authHeaders(token?: string): Record<string, string> {
  if (!token) return {};
  if (token.startsWith('view.')) return { 'x-view-token': token };
  if (token.startsWith('root.')) return { 'x-super-token': token };
  if (token.startsWith('club.')) return { 'x-club-token': token };
  return { Authorization: `Bearer ${token}` };
}

async function parseError(res: Response, fallback: string): Promise<never> {
  let message = fallback;
  try {
    const data = await res.json();
    const raw = data?.detail ?? data?.error;
    if (typeof raw === 'string' && raw.trim()) {
      message = raw;
    } else if (Array.isArray(raw) && raw[0]?.msg) {
      message = String(raw[0].msg);
    }
  } catch {
    // Ignore invalid error body
  }
  const error = new Error(message) as Error & { status?: number };
  error.status = res.status;
  throw error;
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
  if (!res.ok) await parseError(res, 'Không thể thực hiện thao tác Super Admin');
  return res.json();
}

export const api = {
  // Public
  getPublicStats: async (): Promise<PublicStats> => {
    const res = await fetch(`${API_BASE}/public/stats`);
    if (!res.ok) await parseError(res, 'Không thể tải số liệu hệ thống');
    return res.json();
  },

  getPublicConfig: async (): Promise<PublicConfig> => {
    const res = await fetch(`${API_BASE}/public/config`);
    if (!res.ok) await parseError(res, 'Không thể tải cấu hình hệ thống');
    return res.json();
  },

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
      sport?: string;
      region?: string;
      defaultLossFeePerPlayer?: number;
      currency?: string;
    },
    token?: string
  ): Promise<{ club: Club; adminToken: string }> => {
    const res = await fetch(`${API_BASE}/clubs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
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

  createJoinToken: async (
    clubId: number,
    ttlMinutes: number,
    token: string
  ): Promise<JoinTokenCreated> => {
    const res = await fetch(`${API_BASE}/clubs/${clubId}/join-tokens`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      body: JSON.stringify({ ttlMinutes }),
    });
    if (!res.ok) await parseError(res, 'Không thể tạo mã QR vào nhanh');
    return res.json();
  },

  listJoinTokens: async (clubId: number, token: string): Promise<JoinTokenRow[]> => {
    const res = await fetch(`${API_BASE}/clubs/${clubId}/join-tokens`, {
      headers: authHeaders(token),
    });
    if (!res.ok) await parseError(res, 'Không thể tải danh sách mã QR');
    return res.json();
  },

  revokeJoinToken: async (clubId: number, tokenId: number, token: string): Promise<{ success: boolean; message: string }> => {
    const res = await fetch(`${API_BASE}/clubs/${clubId}/join-tokens/${tokenId}`, {
      method: 'DELETE',
      headers: authHeaders(token),
    });
    if (!res.ok) await parseError(res, 'Không thể thu hồi mã QR');
    return res.json();
  },

  verifyJoinToken: async (clubId: number, joinToken: string): Promise<JoinTokenVerifyResult> => {
    const res = await fetch(`${API_BASE}/clubs/${clubId}/verify-join-token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: joinToken }),
    });
    if (!res.ok) await parseError(res, 'Mã QR đã hết hạn hoặc đã bị thu hồi');
    return res.json();
  },

  updateClub: async (id: number, clubData: Partial<Club> & { viewPassword?: string }, token?: string): Promise<Club> => {
    const res = await fetch(`${API_BASE}/clubs/${id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      body: JSON.stringify(clubData),
    });
    if (!res.ok) await parseError(res, 'Không thể cập nhật CLB');
    return res.json();
  },

  // Members
  getMembers: async (clubId: number, token?: string): Promise<Member[]> => {
    const res = await fetch(`${API_BASE}/clubs/${clubId}/members`, {
      headers: authHeaders(token),
    });
    if (!res.ok) await parseError(res, 'Không thể tải thành viên');
    return res.json();
  },

  createMember: async (clubId: number, memberData: Partial<Member>, token?: string): Promise<Member> => {
    const res = await fetch(`${API_BASE}/clubs/${clubId}/members`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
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
        ...authHeaders(token),
      },
      body: JSON.stringify(memberData),
    });
    if (!res.ok) await parseError(res, 'Không thể cập nhật thành viên');
    return res.json();
  },

  // Matches
  getMatches: async (clubId: number, token?: string, page = 1, pageSize = 50): Promise<MatchListOut> => {
    const query = `?page=${page}&page_size=${pageSize}`;
    const res = await fetch(`${API_BASE}/clubs/${clubId}/matches${query}`, {
      headers: authHeaders(token),
    });
    if (!res.ok) await parseError(res, 'Không thể tải lịch sử trận đấu');
    return res.json();
  },

  createMatch: async (clubId: number, matchData: any, token?: string): Promise<Match> => {
    const res = await fetch(`${API_BASE}/clubs/${clubId}/matches`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      body: JSON.stringify(matchData),
    });
    if (!res.ok) await parseError(res, 'Không thể ghi nhận trận đấu');
    return res.json();
  },

  deleteMatch: async (clubId: number, matchId: number, token?: string): Promise<void> => {
    const res = await fetch(`${API_BASE}/clubs/${clubId}/matches/${matchId}`, {
      method: 'DELETE',
      headers: authHeaders(token),
    });
    if (!res.ok) await parseError(res, 'Chỉ Admin mới có quyền xóa trận đấu');
  },

  // Fund & Reports
  getFundReport: async (clubId: number, token?: string): Promise<FundReport> => {
    const res = await fetch(`${API_BASE}/clubs/${clubId}/fund-report`, {
      headers: authHeaders(token),
    });
    if (!res.ok) await parseError(res, 'Không thể tải báo cáo quỹ');
    return res.json();
  },

  createTransaction: async (clubId: number, txData: Partial<Transaction>, token?: string): Promise<Transaction> => {
    const res = await fetch(`${API_BASE}/clubs/${clubId}/transactions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      body: JSON.stringify(txData),
    });
    if (!res.ok) await parseError(res, 'Chỉ Admin mới có quyền thêm bút toán quỹ');
    return res.json();
  },

  deleteTransaction: async (clubId: number, txId: number, token?: string): Promise<void> => {
    const res = await fetch(`${API_BASE}/clubs/${clubId}/transactions/${txId}`, {
      method: 'DELETE',
      headers: authHeaders(token),
    });
    if (!res.ok) await parseError(res, 'Chỉ Admin mới có quyền xóa giao dịch');
  },

  // Tournaments
  getTournaments: async (clubId: number, token?: string): Promise<Tournament[]> => {
    const res = await fetch(`${API_BASE}/clubs/${clubId}/tournaments`, {
      headers: authHeaders(token),
    });
    if (!res.ok) await parseError(res, 'Không thể tải danh sách giải đấu');
    return res.json();
  },

  getTournamentDetail: async (tournamentId: number, token?: string): Promise<{
    tournament: Tournament;
    groups: TournamentGroup[];
    teams: TournamentTeam[];
    matches: TournamentMatch[];
  }> => {
    const res = await fetch(`${API_BASE}/tournaments/${tournamentId}`, {
      headers: authHeaders(token),
    });
    if (!res.ok) await parseError(res, 'Không thể tải chi tiết giải đấu');
    return res.json();
  },

  createTournament: async (clubId: number, tourneyData: any, token?: string): Promise<Tournament> => {
    const res = await fetch(`${API_BASE}/clubs/${clubId}/tournaments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      body: JSON.stringify(tourneyData),
    });
    if (!res.ok) await parseError(res, 'Chỉ Admin mới có quyền tạo giải đấu');
    return res.json();
  },

  updateTournament: async (tournamentId: number, tourneyData: any, token?: string): Promise<Tournament> => {
    const res = await fetch(`${API_BASE}/tournaments/${tournamentId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      body: JSON.stringify(tourneyData),
    });
    if (!res.ok) await parseError(res, 'Chỉ Admin mới có quyền chỉnh sửa giải đấu');
    return res.json();
  },

  startTournament: async (tournamentId: number, token?: string): Promise<Tournament> => {
    const res = await fetch(`${API_BASE}/tournaments/${tournamentId}/start`, {
      method: 'POST',
      headers: authHeaders(token),
    });
    if (!res.ok) await parseError(res, 'Không thể bắt đầu giải đấu');
    return res.json();
  },

  addTournamentTeam: async (tournamentId: number, teamData: any, token?: string): Promise<TournamentTeam> => {
    const res = await fetch(`${API_BASE}/tournaments/${tournamentId}/teams`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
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
        ...authHeaders(token),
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
      headers: authHeaders(token),
    });
    if (!res.ok) await parseError(res, 'Không thể xếp trận tự động');
    return res.json();
  },

  previewTournamentImport: async (
    tournamentId: number,
    payload: {
      filename?: string;
      text?: string;
      base64Content?: string;
      groupCount?: number;
      mode?: string;
    },
    token?: string
  ): Promise<ImportPreview> => {
    const res = await fetch(`${API_BASE}/tournaments/${tournamentId}/import/preview`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) await parseError(res, 'Không thể phân tích dữ liệu nhập');
    return res.json();
  },

  saveTournamentImport: async (
    tournamentId: number,
    groups: ImportSaveGroupInput[],
    token?: string
  ): Promise<ImportSaveResult> => {
    const res = await fetch(`${API_BASE}/tournaments/${tournamentId}/import/save`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      body: JSON.stringify({ groups }),
    });
    if (!res.ok) await parseError(res, 'Không thể lưu danh sách VĐV');
    return res.json();
  },

  updateTournamentMatchScore: async (tournamentId: number, matchId: number, scoreData: any, token?: string): Promise<TournamentMatch> => {
    return api.updateTournamentMatch(tournamentId, matchId, scoreData, token);
  },

  updateTournamentMatch: async (tournamentId: number, matchId: number, matchData: any, token?: string): Promise<TournamentMatch> => {
    const res = await fetch(`${API_BASE}/tournaments/${tournamentId}/matches/${matchId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      body: JSON.stringify(matchData),
    });
    if (!res.ok) await parseError(res, 'Chỉ Admin mới có quyền chỉnh sửa trận đấu');
    return res.json();
  },

  deleteTournamentMatch: async (tournamentId: number, matchId: number, token?: string): Promise<void> => {
    const res = await fetch(`${API_BASE}/tournaments/${tournamentId}/matches/${matchId}`, {
      method: 'DELETE',
      headers: authHeaders(token),
    });
    if (!res.ok) await parseError(res, 'Không thể xóa trận đấu');
  },

  resetTournamentMatchResult: async (tournamentId: number, matchId: number, token?: string): Promise<TournamentMatch> => {
    const res = await fetch(`${API_BASE}/tournaments/${tournamentId}/matches/${matchId}/result`, {
      method: 'DELETE',
      headers: authHeaders(token),
    });
    if (!res.ok) await parseError(res, 'Không thể xóa kết quả trận đấu');
    return res.json();
  },

  updateTournamentPodium: async (tournamentId: number, podiumData: any, token?: string): Promise<Tournament> => {
    const res = await fetch(`${API_BASE}/tournaments/${tournamentId}/podium`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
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

  superAccessLog: async (token: string, clubId: number, mode: 'view' | 'impersonate' = 'view'): Promise<{ success: boolean }> => {
    return superRequest(`/clubs/${clubId}/access-log`, token, {
      method: 'POST',
      body: JSON.stringify({ mode }),
    });
  },

  superAuditLogs: async (token: string): Promise<AuditLogRow[]> => {
    return superRequest('/audit-logs', token);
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
        ...authHeaders(token),
      },
      body: JSON.stringify(user),
    });
    if (!res.ok) await parseError(res, 'Không thể đồng bộ người dùng');
    return res.json();
  },
};
