import {
  Club,
  Member,
  Match,
  MatchListOut,
  Tournament,
  TournamentCategory,
  TournamentGroup,
  TournamentTeam,
  TournamentMatch,
  FundReport,
  Transaction,
  SuperOverview,
  SuperClubRow,
  SuperTournamentRow,
  PublicStats,
  PublicUpcomingTournament,
  PublicConfig,
  JoinTokenCreated,
  JoinTokenRow,
  JoinTokenVerifyResult,
  ImportPreview,
  ImportSaveGroupInput,
  ImportSaveResult,
  AuditLogRow,
  LiveListOut,
  LiveSnapshot,
  LiveRefereeCreated,
  LiveRefereeRow,
  RefereeProfile,
  RefereeAuthResponse,
  RefereeInviteInfo,
  RefereeMeOut,
  RefereeWorkspace,
  TournamentRefereeInviteAdmin,
  TournamentRefereeRow,
  MatchRefereeAssignResult,
} from '../types/index.ts';

const API_BASE = '/api';

export function getAuthHeaders(token?: string): Record<string, string> {
  if (!token) return {};
  if (token.startsWith('view.')) return { 'x-view-token': token };
  if (token.startsWith('root.')) return { 'x-super-token': token };
  if (token.startsWith('club.')) return { 'x-club-token': token };
  return { Authorization: `Bearer ${token}` };
}

function authHeaders(token?: string): Record<string, string> {
  return getAuthHeaders(token);
}

export interface LiveAuth {
  token?: string;
  refereeToken?: string;
  refereeSession?: string;
}

export function liveAuthHeaders(auth: LiveAuth): Record<string, string> {
  if (auth.refereeToken) return { 'X-Referee-Token': auth.refereeToken };
  if (auth.refereeSession) return { 'X-Referee-Session': auth.refereeSession };
  return getAuthHeaders(auth.token);
}

async function liveJson<T>(
  path: string,
  auth: LiveAuth,
  options: RequestInit = {},
  fallback = 'Không thể thực hiện thao tác tỉ số trực tiếp'
): Promise<T> {
  const res = await apiFetchWithFallback(
    `${API_BASE}${path}`,
    {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...liveAuthHeaders(auth),
        ...(options.headers || {}),
      },
    },
    fallback
  );
  if (!res.ok) await parseError(res, fallback);
  return res.json();
}

const requestMethods = new WeakMap<Response, string>();
const DEFAULT_API_TIMEOUT_MS = 20000;

export class ApiError extends Error {
  status?: number;
  isNetworkError?: boolean;
  reason?: string;

  constructor(
    message: string,
    options?: { status?: number; isNetworkError?: boolean; reason?: string }
  ) {
    super(message);
    Object.setPrototypeOf(this, new.target.prototype);
    this.name = 'ApiError';
    if (options?.status !== undefined) this.status = options.status;
    if (options?.isNetworkError) this.isNetworkError = true;
    if (options?.reason) this.reason = options.reason;
  }
}

function isApiNetworkError(err: unknown): err is ApiError {
  return err instanceof ApiError && Boolean(err.isNetworkError);
}

async function apiFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
  timeoutMs = DEFAULT_API_TIMEOUT_MS
): Promise<Response> {
  const method = (init?.method || 'GET').toUpperCase();
  const url =
    typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  const controller = new AbortController();
  const externalSignal = init?.signal;
  let timedOut = false;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    const res = await fetch(input, { ...init, signal: controller.signal });
    requestMethods.set(res, method);
    return res;
  } catch (err: any) {
    if (externalSignal?.aborted && !timedOut) throw err;
    const rawDetail = timedOut
      ? `Quá thời gian chờ ${timeoutMs}ms`
      : err?.message || String(err);
    console.error('[api] Không thể kết nối máy chủ:', {
      method,
      url,
      timeoutMs,
      timedOut,
      detail: rawDetail,
      error: err,
    });
    throw new ApiError('Không thể kết nối đến máy chủ, vui lòng thử lại.', {
      isNetworkError: true,
      reason: timedOut ? 'timeout' : 'network',
    });
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

async function apiFetchWithFallback(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  fallback: string
): Promise<Response> {
  try {
    return await apiFetch(input, init);
  } catch (err) {
    if (isApiNetworkError(err)) {
      throw new ApiError(fallback, { isNetworkError: true, reason: err.reason });
    }
    throw err;
  }
}

const TECHNICAL_ERROR_PATTERNS: RegExp[] = [
  /^method not allowed$/i,
  /^not found$/i,
  /^internal server error$/i,
  /^bad request$/i,
  /^unauthorized$/i,
  /^forbidden$/i,
  /^unprocessable entity$/i,
  /^request entity too large$/i,
  /^too many requests$/i,
  /^service unavailable$/i,
  /^gateway timeout$/i,
  /^failed to fetch$/i,
  /^network ?error/i,
  /^load failed$/i,
  /^failed to load/i,
  /^(field required|input should|value is not a valid|string should|extra inputs are not permitted|there was an error parsing the body|json decode error)/i,
  /^invalid http request/i,
  /^detail$/i,
];

const VIETNAMESE_DIACRITIC = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;

export function normalizeErrorMessage(raw: unknown, fallback: string, status?: number): string {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return fallback;
  if (status !== undefined && status >= 500) return fallback;
  if (TECHNICAL_ERROR_PATTERNS.some((re) => re.test(text))) return fallback;
  if (
    status !== undefined &&
    (status === 405 || status === 404 || status === 422) &&
    !VIETNAMESE_DIACRITIC.test(text) &&
    /^[\x20-\x7E]+$/.test(text)
  ) {
    return fallback;
  }
  return text;
}

export function getApiErrorMessage(err: unknown, fallback: string): string {
  const candidate = err as
    | { message?: unknown; status?: unknown; isNetworkError?: boolean }
    | null
    | undefined;
  if (candidate?.isNetworkError) return fallback;
  const status = typeof candidate?.status === 'number' ? candidate.status : undefined;
  return normalizeErrorMessage(candidate?.message, fallback, status);
}

async function parseError(res: Response, fallback: string): Promise<never> {
  let rawDetail: unknown = null;
  try {
    const rawText = await res.text();
    if (rawText) {
      try {
        const data = JSON.parse(rawText);
        const raw = data?.detail ?? data?.error;
        if (typeof raw === 'string' && raw.trim()) {
          rawDetail = raw;
        } else if (Array.isArray(raw) && raw[0]?.msg) {
          rawDetail = String(raw[0].msg);
        }
      } catch {
        rawDetail = rawText.slice(0, 300);
      }
    }
  } catch {
    // Ignore unreadable error body
  }
  const message = normalizeErrorMessage(rawDetail, fallback, res.status);
  const method = requestMethods.get(res) || 'GET';
  console.error('[api] Yêu cầu thất bại:', {
    method,
    url: res.url,
    status: res.status,
    statusText: res.statusText,
    detail: rawDetail,
    fallback,
  });
  const error = new Error(message) as Error & { status?: number };
  error.status = res.status;
  throw error;
}

async function superRequest<T>(path: string, token: string, options: RequestInit = {}): Promise<T> {
  const res = await apiFetch(`${API_BASE}/super${path}`, {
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
    const res = await apiFetch(`${API_BASE}/public/stats`);
    if (!res.ok) await parseError(res, 'Không thể tải số liệu hệ thống');
    return res.json();
  },

  getPublicUpcomingTournaments: async (): Promise<PublicUpcomingTournament[]> => {
    const res = await apiFetch(`${API_BASE}/public/upcoming-tournaments`);
    if (!res.ok) await parseError(res, 'Không thể tải danh sách giải đấu sắp diễn ra');
    return res.json();
  },

  getPublicConfig: async (): Promise<PublicConfig> => {
    const res = await apiFetch(`${API_BASE}/public/config`);
    if (!res.ok) await parseError(res, 'Không thể tải cấu hình hệ thống');
    return res.json();
  },

  // Clubs
  getClubs: async (): Promise<Club[]> => {
    const res = await apiFetch(`${API_BASE}/clubs`);
    if (!res.ok) await parseError(res, 'Không thể tải danh sách CLB');
    return res.json();
  },

  getClubBySlug: async (slug: string): Promise<Club> => {
    const res = await apiFetch(`${API_BASE}/clubs/slug/${encodeURIComponent(slug)}`);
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
    const res = await apiFetch(`${API_BASE}/clubs`, {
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
    const res = await apiFetch(`${API_BASE}/clubs/login`, {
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
    const res = await apiFetch(`${API_BASE}/clubs/${clubId}/login`, {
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
    const res = await apiFetch(`${API_BASE}/clubs/verify-view`, {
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
    const res = await apiFetch(`${API_BASE}/clubs/${clubId}/verify-view`, {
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
    const res = await apiFetch(`${API_BASE}/clubs/${clubId}/join-tokens`, {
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
    const res = await apiFetch(`${API_BASE}/clubs/${clubId}/join-tokens`, {
      headers: authHeaders(token),
    });
    if (!res.ok) await parseError(res, 'Không thể tải danh sách mã QR');
    return res.json();
  },

  revokeJoinToken: async (clubId: number, tokenId: number, token: string): Promise<{ success: boolean; message: string }> => {
    const res = await apiFetch(`${API_BASE}/clubs/${clubId}/join-tokens/${tokenId}`, {
      method: 'DELETE',
      headers: authHeaders(token),
    });
    if (!res.ok) await parseError(res, 'Không thể thu hồi mã QR');
    return res.json();
  },

  verifyJoinToken: async (clubId: number, joinToken: string): Promise<JoinTokenVerifyResult> => {
    const res = await apiFetch(`${API_BASE}/clubs/${clubId}/verify-join-token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: joinToken }),
    });
    if (!res.ok) await parseError(res, 'Mã QR đã hết hạn hoặc đã bị thu hồi');
    return res.json();
  },

  verifyRefereeClubView: async (
    clubId: number,
    refereeSession: string
  ): Promise<{ success: boolean; viewToken: string }> => {
    const res = await apiFetch(`${API_BASE}/clubs/${clubId}/verify-referee-view`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Referee-Session': refereeSession,
      },
    });
    if (!res.ok) await parseError(res, 'Không thể xác thực quyền trọng tài');
    return res.json();
  },

  updateClub: async (id: number, clubData: Partial<Club> & { viewPassword?: string }, token?: string): Promise<Club> => {
    const res = await apiFetch(`${API_BASE}/clubs/${id}`, {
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

  getClubAdmin: async (id: number, token?: string): Promise<Club> => {
    const res = await apiFetch(`${API_BASE}/clubs/${id}/admin`, {
      headers: authHeaders(token),
    });
    if (!res.ok) await parseError(res, 'Không thể tải thông tin câu lạc bộ');
    return res.json();
  },

  updateClubAdminCredentials: async (
    clubId: number,
    data: { currentPassword: string; newUsername?: string; newPassword?: string },
    token?: string
  ): Promise<{ club: Club; adminToken: string }> => {
    const res = await apiFetch(`${API_BASE}/clubs/${clubId}/admin-credentials`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      body: JSON.stringify(data),
    });
    if (!res.ok) await parseError(res, 'Không thể cập nhật tài khoản Admin');
    return res.json();
  },

  getClubAuditLogs: async (
    clubId: number,
    token?: string,
    limit = 50
  ): Promise<AuditLogRow[]> => {
    const res = await apiFetch(`${API_BASE}/clubs/${clubId}/audit-logs?limit=${limit}`, {
      headers: authHeaders(token),
    });
    if (!res.ok) await parseError(res, 'Không thể tải nhật ký hoạt động CLB');
    return res.json();
  },

  // Members
  getMembers: async (clubId: number, token?: string): Promise<Member[]> => {
    const res = await apiFetch(`${API_BASE}/clubs/${clubId}/members`, {
      headers: authHeaders(token),
    });
    if (!res.ok) await parseError(res, 'Không thể tải thành viên');
    return res.json();
  },

  createMember: async (clubId: number, memberData: Partial<Member>, token?: string): Promise<Member> => {
    const res = await apiFetch(`${API_BASE}/clubs/${clubId}/members`, {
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
    const res = await apiFetch(`${API_BASE}/clubs/${clubId}/members/${memberId}`, {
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

  deleteMember: async (clubId: number, memberId: number, token?: string): Promise<void> => {
    const res = await apiFetch(`${API_BASE}/clubs/${clubId}/members/${memberId}`, {
      method: 'DELETE',
      headers: authHeaders(token),
    });
    if (!res.ok) await parseError(res, 'Không thể xóa thành viên');
  },

  // Matches
  getMatches: async (clubId: number, token?: string, page = 1, pageSize = 50): Promise<MatchListOut> => {
    const query = `?page=${page}&page_size=${pageSize}`;
    const res = await apiFetch(`${API_BASE}/clubs/${clubId}/matches${query}`, {
      headers: authHeaders(token),
    });
    if (!res.ok) await parseError(res, 'Không thể tải lịch sử trận đấu');
    return res.json();
  },

  createMatch: async (clubId: number, matchData: any, token?: string): Promise<Match> => {
    const res = await apiFetch(`${API_BASE}/clubs/${clubId}/matches`, {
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
    const res = await apiFetch(`${API_BASE}/clubs/${clubId}/matches/${matchId}`, {
      method: 'DELETE',
      headers: authHeaders(token),
    });
    if (!res.ok) await parseError(res, 'Chỉ Admin mới có quyền xóa trận đấu');
  },

  // Fund & Reports
  getFundReport: async (clubId: number, token?: string): Promise<FundReport> => {
    const res = await apiFetch(`${API_BASE}/clubs/${clubId}/fund-report`, {
      headers: authHeaders(token),
    });
    if (!res.ok) await parseError(res, 'Không thể tải báo cáo quỹ');
    return res.json();
  },

  createTransaction: async (clubId: number, txData: Partial<Transaction>, token?: string): Promise<Transaction> => {
    const res = await apiFetch(`${API_BASE}/clubs/${clubId}/transactions`, {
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
    const res = await apiFetch(`${API_BASE}/clubs/${clubId}/transactions/${txId}`, {
      method: 'DELETE',
      headers: authHeaders(token),
    });
    if (!res.ok) await parseError(res, 'Chỉ Admin mới có quyền xóa giao dịch');
  },

  updateTransaction: async (
    clubId: number,
    txId: number,
    txData: Partial<Pick<Transaction, 'type' | 'category' | 'amount' | 'description' | 'date'>>,
    token?: string
  ): Promise<Transaction> => {
    const res = await apiFetch(`${API_BASE}/clubs/${clubId}/transactions/${txId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      body: JSON.stringify(txData),
    });
    if (!res.ok) await parseError(res, 'Không thể cập nhật giao dịch');
    return res.json();
  },

  // Tournaments
  getTournaments: async (clubId: number, token?: string): Promise<Tournament[]> => {
    const res = await apiFetch(`${API_BASE}/clubs/${clubId}/tournaments`, {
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
    const res = await apiFetch(`${API_BASE}/tournaments/${tournamentId}`, {
      headers: authHeaders(token),
    });
    if (!res.ok) await parseError(res, 'Không thể tải chi tiết giải đấu');
    return res.json();
  },

  createTournament: async (clubId: number, tourneyData: any, token?: string): Promise<Tournament> => {
    const res = await apiFetch(`${API_BASE}/clubs/${clubId}/tournaments`, {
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
    const res = await apiFetch(`${API_BASE}/tournaments/${tournamentId}`, {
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

  deleteTournament: async (tournamentId: number, token?: string): Promise<void> => {
    const res = await apiFetchWithFallback(
      `${API_BASE}/tournaments/${tournamentId}`,
      {
        method: 'DELETE',
        headers: authHeaders(token),
      },
      'Không thể xóa giải đấu, vui lòng thử lại.'
    );
    if (!res.ok) await parseError(res, 'Không thể xóa giải đấu');
  },

  startTournament: async (tournamentId: number, token?: string): Promise<Tournament> => {
    const res = await apiFetchWithFallback(
      `${API_BASE}/tournaments/${tournamentId}/start`,
      {
        method: 'POST',
        headers: authHeaders(token),
      },
      'Không thể bắt đầu giải đấu, vui lòng thử lại.'
    );
    if (!res.ok) await parseError(res, 'Không thể bắt đầu giải đấu');
    return res.json();
  },

  addTournamentTeam: async (tournamentId: number, teamData: any, token?: string): Promise<TournamentTeam> => {
    const res = await apiFetch(`${API_BASE}/tournaments/${tournamentId}/teams`, {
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

  updateTournamentTeam: async (tournamentId: number, teamId: number, teamData: any, token?: string): Promise<TournamentTeam> => {
    const res = await apiFetch(`${API_BASE}/tournaments/${tournamentId}/teams/${teamId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      body: JSON.stringify(teamData),
    });
    if (!res.ok) await parseError(res, 'Không thể cập nhật đội');
    return res.json();
  },

  deleteTournamentTeam: async (tournamentId: number, teamId: number, token?: string): Promise<void> => {
    const res = await apiFetch(`${API_BASE}/tournaments/${tournamentId}/teams/${teamId}`, {
      method: 'DELETE',
      headers: authHeaders(token),
    });
    if (!res.ok) await parseError(res, 'Không thể xóa đội');
  },

  createTournamentCategory: async (tournamentId: number, categoryData: any, token?: string): Promise<TournamentCategory> => {
    const res = await apiFetch(`${API_BASE}/tournaments/${tournamentId}/categories`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      body: JSON.stringify(categoryData),
    });
    if (!res.ok) await parseError(res, 'Không thể thêm hạng mục');
    return res.json();
  },

  updateTournamentCategory: async (tournamentId: number, categoryId: number, categoryData: any, token?: string): Promise<TournamentCategory> => {
    const res = await apiFetch(`${API_BASE}/tournaments/${tournamentId}/categories/${categoryId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      body: JSON.stringify(categoryData),
    });
    if (!res.ok) await parseError(res, 'Không thể cập nhật hạng mục');
    return res.json();
  },

  deleteTournamentCategory: async (tournamentId: number, categoryId: number, token?: string): Promise<void> => {
    const res = await apiFetch(`${API_BASE}/tournaments/${tournamentId}/categories/${categoryId}`, {
      method: 'DELETE',
      headers: authHeaders(token),
    });
    if (!res.ok) await parseError(res, 'Không thể xóa hạng mục');
  },

  addTournamentMatch: async (tournamentId: number, matchData: any, token?: string): Promise<TournamentMatch> => {
    const res = await apiFetch(`${API_BASE}/tournaments/${tournamentId}/matches`, {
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
    token?: string,
    categoryId?: number | null
  ): Promise<{ created: number; message: string }> => {
    const query = categoryId != null ? `?category_id=${categoryId}` : '';
    const res = await apiFetch(`${API_BASE}/tournaments/${tournamentId}/auto-schedule${query}`, {
      method: 'POST',
      headers: authHeaders(token),
    });
    if (!res.ok) await parseError(res, 'Không thể xếp trận tự động');
    return res.json();
  },

  downloadTournamentImportTemplate: async (
    tournamentId: number,
    token?: string
  ): Promise<Blob> => {
    const res = await apiFetch(`${API_BASE}/tournaments/${tournamentId}/import/template`, {
      headers: authHeaders(token),
    });
    if (!res.ok) await parseError(res, 'Không thể tải file mẫu nhập VĐV');
    return res.blob();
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
    const res = await apiFetch(`${API_BASE}/tournaments/${tournamentId}/import/preview`, {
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
    const res = await apiFetch(`${API_BASE}/tournaments/${tournamentId}/import/save`, {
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
    const res = await apiFetch(`${API_BASE}/tournaments/${tournamentId}/matches/${matchId}`, {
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
    const res = await apiFetch(`${API_BASE}/tournaments/${tournamentId}/matches/${matchId}`, {
      method: 'DELETE',
      headers: authHeaders(token),
    });
    if (!res.ok) await parseError(res, 'Không thể xóa trận đấu');
  },

  resetTournamentMatchResult: async (tournamentId: number, matchId: number, token?: string): Promise<TournamentMatch> => {
    const res = await apiFetch(`${API_BASE}/tournaments/${tournamentId}/matches/${matchId}/result`, {
      method: 'DELETE',
      headers: authHeaders(token),
    });
    if (!res.ok) await parseError(res, 'Không thể xóa kết quả trận đấu');
    return res.json();
  },

  updateTournamentPodium: async (tournamentId: number, podiumData: any, token?: string): Promise<Tournament> => {
    const res = await apiFetch(`${API_BASE}/tournaments/${tournamentId}/podium`, {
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

// Live scoring (realtime)
  getClubLive: async (clubId: number, token?: string): Promise<LiveListOut> => {
    return liveJson(`/clubs/${clubId}/live`, { token }, {}, 'Không thể tải danh sách trận trực tiếp');
  },

  getTournamentLive: async (tournamentId: number, token?: string): Promise<LiveListOut> => {
    return liveJson(`/tournaments/${tournamentId}/live`, { token }, {}, 'Không thể tải tỉ số trực tiếp của giải');
  },

  getLive: async (liveId: number, auth: LiveAuth = {}): Promise<LiveSnapshot> => {
    return liveJson(`/live/${liveId}`, auth, {}, 'Không thể tải trận đấu trực tiếp');
  },

  getRefereeMe: async (refereeToken: string): Promise<LiveSnapshot> => {
    return liveJson('/live/referee/me', { refereeToken }, {}, 'Mã trọng tài không hợp lệ hoặc đã hết hiệu lực');
  },

  createLive: async (
    clubId: number,
    payload: Record<string, unknown>,
    auth: LiveAuth
  ): Promise<{ live: LiveSnapshot; referee: LiveRefereeCreated | null; existing: boolean }> => {
    return liveJson(
      `/clubs/${clubId}/live`,
      auth,
      { method: 'POST', body: JSON.stringify(payload) },
      'Không bắt đầu được trận trực tiếp, vui lòng thử lại.'
    );
  },

  // Referee invite links + referee accounts
  getTournamentRefereeInvite: async (
    tournamentId: number,
    token?: string
  ): Promise<TournamentRefereeInviteAdmin> => {
    return liveJson(
      `/tournaments/${tournamentId}/referee-invite`,
      { token },
      {},
      'Không thể tải link mời trọng tài'
    );
  },

  createTournamentRefereeInvite: async (
    tournamentId: number,
    token?: string
  ): Promise<TournamentRefereeInviteAdmin> => {
    return liveJson(
      `/tournaments/${tournamentId}/referee-invite`,
      { token },
      { method: 'POST', body: '{}' },
      'Không thể tạo link mời trọng tài'
    );
  },

  revokeTournamentRefereeInvite: async (
    tournamentId: number,
    token?: string
  ): Promise<TournamentRefereeInviteAdmin & { success: boolean }> => {
    return liveJson(
      `/tournaments/${tournamentId}/referee-invite`,
      { token },
      { method: 'DELETE' },
      'Không thể thu hồi link mời trọng tài'
    );
  },

  removeTournamentReferee: async (
    tournamentId: number,
    refereeId: number,
    token?: string
  ): Promise<{ success: boolean; message: string }> => {
    return liveJson(
      `/tournaments/${tournamentId}/referees/${refereeId}`,
      { token },
      { method: 'DELETE' },
      'Không thể gỡ trọng tài khỏi giải'
    );
  },

  listTournamentReferees: async (
    tournamentId: number,
    token?: string
  ): Promise<{ referees: TournamentRefereeRow[] }> => {
    return liveJson(
      `/tournaments/${tournamentId}/referees`,
      { token },
      {},
      'Không thể tải danh sách trọng tài của giải'
    );
  },

  assignMatchReferee: async (
    tournamentId: number,
    matchId: number,
    refereeId: number | null,
    token?: string
  ): Promise<MatchRefereeAssignResult> => {
    return liveJson(
      `/tournaments/${tournamentId}/matches/${matchId}/referee`,
      { token },
      { method: 'PUT', body: JSON.stringify({ refereeId }) },
      'Không thể phân công trọng tài cho trận này'
    );
  },

  getRefereeInvite: async (inviteToken: string): Promise<RefereeInviteInfo> => {
    const res = await apiFetchWithFallback(
      `${API_BASE}/referee/invite/${encodeURIComponent(inviteToken)}`,
      {},
      'Không thể tải thông tin link mời trọng tài'
    );
    if (!res.ok) await parseError(res, 'Link mời trọng tài không hợp lệ hoặc đã hết hiệu lực');
    return res.json();
  },

  refereeRegister: async (payload: {
    fullName: string;
    phone: string;
    password: string;
    inviteToken?: string;
  }): Promise<RefereeAuthResponse> => {
    const res = await apiFetchWithFallback(
      `${API_BASE}/referee/register`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      'Không thể đăng ký tài khoản trọng tài'
    );
    if (!res.ok) await parseError(res, 'Không thể đăng ký tài khoản trọng tài');
    return res.json();
  },

  refereeLogin: async (payload: {
    phone: string;
    password: string;
    inviteToken?: string;
  }): Promise<RefereeAuthResponse> => {
    const res = await apiFetchWithFallback(
      `${API_BASE}/referee/login`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      'Không thể đăng nhập trọng tài'
    );
    if (!res.ok) await parseError(res, 'Không thể đăng nhập trọng tài');
    return res.json();
  },

  refereeGoogle: async (payload: {
    credential: string;
    inviteToken?: string;
  }): Promise<RefereeAuthResponse> => {
    const res = await apiFetchWithFallback(
      `${API_BASE}/referee/google`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      'Không thể đăng nhập bằng Google'
    );
    if (!res.ok) await parseError(res, 'Không thể đăng nhập bằng Google');
    return res.json();
  },

  refereeMe: async (refereeSession: string): Promise<RefereeMeOut> => {
    return liveJson(
      '/referee/me',
      { refereeSession },
      {},
      'Phiên đăng nhập trọng tài không hợp lệ hoặc đã hết hạn'
    );
  },

  acceptRefereeInvite: async (
    inviteToken: string,
    refereeSession: string
  ): Promise<{ success: boolean; tournamentId: number; tournamentName: string; joinedAt: string }> => {
    return liveJson(
      `/referee/invite/${encodeURIComponent(inviteToken)}/accept`,
      { refereeSession },
      { method: 'POST', body: '{}' },
      'Không thể tham gia làm trọng tài cho giải này'
    );
  },

  refereeTournament: async (
    refereeSession: string,
    tournamentId: number
  ): Promise<RefereeWorkspace> => {
    return liveJson(
      `/referee/tournaments/${tournamentId}`,
      { refereeSession },
      {},
      'Không thể tải thông tin giải đấu'
    );
  },

  createLiveReferee: async (
    liveId: number,
    name: string,
    token: string
  ): Promise<LiveRefereeCreated> => {
    return liveJson(
      `/live/${liveId}/referees`,
      { token },
      { method: 'POST', body: JSON.stringify({ name }) },
      'Không thể tạo mã trọng tài'
    );
  },

  listLiveReferees: async (liveId: number, token: string): Promise<LiveRefereeRow[]> => {
    return liveJson(`/live/${liveId}/referees`, { token }, {}, 'Không thể tải danh sách trọng tài');
  },

  revokeLiveReferee: async (
    liveId: number,
    refereeId: number,
    token: string
  ): Promise<{ success: boolean; message: string }> => {
    return liveJson(
      `/live/${liveId}/referees/${refereeId}`,
      { token },
      { method: 'DELETE' },
      'Không thể thu hồi mã trọng tài'
    );
  },

  updateLive: async (
    liveId: number,
    payload: { rules?: Record<string, unknown>; publicView?: boolean },
    token: string
  ): Promise<LiveSnapshot> => {
    return liveJson(
      `/live/${liveId}`,
      { token },
      { method: 'PATCH', body: JSON.stringify(payload) },
      'Không thể cập nhật trận trực tiếp'
    );
  },

  claimLive: async (liveId: number, auth: LiveAuth): Promise<LiveSnapshot> => {
    return liveJson(`/live/${liveId}/claim`, auth, { method: 'POST', body: '{}' }, 'Không thể nhận quyền điều khiển trận');
  },

  releaseLive: async (liveId: number, token: string): Promise<LiveSnapshot> => {
    return liveJson(`/live/${liveId}/release`, { token }, { method: 'POST', body: '{}' }, 'Không thể nhường quyền điều khiển');
  },

  postLiveEvent: async (
    liveId: number,
    payload: { eventId: string; action: string; side?: number | null; clientTimestamp?: string },
    auth: LiveAuth
  ): Promise<LiveSnapshot & { duplicate: boolean }> => {
    return liveJson(
      `/live/${liveId}/events`,
      auth,
      { method: 'POST', body: JSON.stringify(payload) },
      'Không thể ghi điểm'
    );
  },

  finalizeLive: async (
    liveId: number,
    payload: { confirm: boolean; eventId?: string; clientTimestamp?: string },
    auth: LiveAuth
  ): Promise<LiveSnapshot & { alreadyFinalized: boolean }> => {
    return liveJson(
      `/live/${liveId}/finalize`,
      auth,
      { method: 'POST', body: JSON.stringify(payload) },
      'Không thể chốt kết quả trận đấu'
    );
  },

  cancelLive: async (liveId: number, token: string): Promise<LiveSnapshot> => {
    return liveJson(`/live/${liveId}/cancel`, { token }, { method: 'POST', body: '{}' }, 'Không thể hủy trận trực tiếp');
  },

  // Super Admin
  superLogin: async (username: string, password: string): Promise<{ username: string; superToken: string }> => {
    const res = await apiFetch(`${API_BASE}/super/login`, {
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

  superUpdateClub: async (
    token: string,
    clubId: number,
    data: Partial<Club> & { dataClass?: string }
  ): Promise<Club> => {
    return superRequest(`/clubs/${clubId}`, token, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  },

  superListTournaments: async (token: string): Promise<SuperTournamentRow[]> => {
    return superRequest('/tournaments', token);
  },

  superDeleteTournament: async (
    token: string,
    tournamentId: number
  ): Promise<{ success: boolean; message: string }> => {
    return superRequest(`/tournaments/${tournamentId}`, token, { method: 'DELETE' });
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

  superAuditLogs: async (
    token: string,
    params?: { limit?: number; clubId?: number; action?: string; role?: string; q?: string }
  ): Promise<AuditLogRow[]> => {
    const search = new URLSearchParams();
    if (params?.limit !== undefined) search.set('limit', String(params.limit));
    if (params?.clubId !== undefined) search.set('club_id', String(params.clubId));
    if (params?.action) search.set('action', params.action);
    if (params?.role) search.set('role', params.role);
    if (params?.q) search.set('q', params.q);
    const query = search.toString();
    return superRequest(`/audit-logs${query ? `?${query}` : ''}`, token);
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
    const res = await apiFetch(`${API_BASE}/auth/sync`, {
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
