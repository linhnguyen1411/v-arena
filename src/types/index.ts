export interface Club {
  id: number;
  name: string;
  slug: string;
  description: string | null;
  location: string | null;
  phone?: string | null;
  logoUrl: string | null;
  defaultLossFeePerPlayer: number;
  currency: string;
  sport: string;
  region: string;
  adminUsername?: string | null;
  adminUid?: string | null;
  dataClass: string;
  isPublic?: boolean;
  createdAt: string;
}

export interface Member {
  id: number;
  clubId: number;
  name: string;
  nickname: string | null;
  phone: string | null;
  dateOfBirth: string | null;
  avatarUrl: string | null;
  skillLevel: 'beginner' | 'intermediate' | 'advanced' | 'pro';
  dominantHand: 'left' | 'right';
  level: string;
  gender: string;
  isActive: boolean;
  totalMatches: number;
  totalWins: number;
  totalLosses: number;
  totalFundContributed: number;
  createdAt: string;
}

export interface Match {
  id: number;
  clubId: number;
  matchType: 'singles' | 'doubles';
  status: 'completed' | 'in_progress';
  team1Player1Id: number | null;
  team1Player2Id: number | null;
  team1Name: string;
  team2Player1Id: number | null;
  team2Player2Id: number | null;
  team2Name: string;
  setsTeam1: number;
  setsTeam2: number;
  detailScore: string;
  winnerTeam: 1 | 2;
  lossFeePerPlayer: number;
  totalFundCollected: number;
  isFundPaid: boolean;
  note: string | null;
  courtName: string | null;
  tournamentId: number | null;
  recordedBy: string | null;
  playedAt: string;
  createdAt: string;
  expectedFund: number;
  missingFund: number;
}

export interface MatchListOut {
  items: Match[];
  total: number;
  incompleteCount: number;
  page: number;
  pageSize: number;
}

export interface Transaction {
  id: number;
  clubId: number;
  type: string;
  category: 'income' | 'expense';
  amount: number;
  description: string;
  relatedMatchId: number | null;
  payerMemberId: number | null;
  date: string;
  recordedBy: string | null;
  createdAt: string;
}

export interface TournamentCourt {
  id: number;
  tournamentId: number;
  name: string;
  orderIndex: number;
  createdAt: string;
}

export interface TournamentCategory {
  id: number;
  tournamentId: number;
  name: string;
  format: 'round_robin' | 'group_stage_knockout' | 'knockout';
  matchType: 'singles' | 'doubles';
  pairGender: '' | 'male' | 'female' | 'mixed' | 'other';
  level: string;
  status: 'draft' | 'scheduled' | 'ongoing' | 'completed';
  championTeam: string | null;
  runnerUpTeam: string | null;
  thirdPlaceTeam: string | null;
  liveRules?: LiveRules | null;
  autoAdvanceKnockout?: boolean;
  hasThirdPlaceMatch?: boolean;
  orderIndex: number;
  createdAt: string;
}

export interface TournamentCategoryInput {
  id?: number | null;
  name?: string;
  format?: 'round_robin' | 'group_stage_knockout' | 'knockout';
  matchType?: 'singles' | 'doubles';
  pairGender?: '' | 'male' | 'female' | 'mixed' | 'other';
  level?: string;
  groupCount?: number;
  liveRules?: LiveRules | Record<string, unknown> | null;
  autoAdvanceKnockout?: boolean;
  hasThirdPlaceMatch?: boolean;
}

export interface Tournament {
  id: number;
  clubId: number;
  name: string;
  description: string | null;
  sport: string | null;
  format: 'round_robin' | 'group_stage_knockout' | 'knockout';
  matchType: 'singles' | 'doubles';
  status: 'draft' | 'scheduled' | 'ongoing' | 'completed';
  prizePool: string | null;
  championTeam: string | null;
  runnerUpTeam: string | null;
  thirdPlaceTeam: string | null;
  startDate: string | null;
  endDate: string | null;
  rulesNote: string | null;
  backgroundUrl?: string | null;
  autoAdvanceKnockout?: boolean;
  hasThirdPlaceMatch?: boolean;
  liveRules?: LiveRules | null;
  courts?: TournamentCourt[];
  categories?: TournamentCategory[];
  createdAt: string;
}

export interface TournamentGroup {
  id: number;
  tournamentId: number;
  categoryId?: number | null;
  name: string;
  createdAt: string;
}

export interface TournamentTeam {
  id: number;
  tournamentId: number;
  categoryId?: number | null;
  groupId: number | null;
  name: string;
  player1Id: number | null;
  player2Id: number | null;
  player1Name: string | null;
  player2Name: string | null;
  level: string;
  gender: string;
  isPending: boolean;
  points: number;
  matchesPlayed: number;
  matchesWon: number;
  matchesLost: number;
  setsWon: number;
  setsLost: number;
  pointDifference: number;
  rank: number;
  createdAt: string;
}

export interface TournamentMatch {
  id: number;
  tournamentId: number;
  categoryId?: number | null;
  groupId: number | null;
  stage: 'group' | 'quarter_final' | 'semi_final' | 'final' | 'third_place';
  roundName: string;
  team1Id: number | null;
  team2Id: number | null;
  score: string | null;
  winnerTeamId: number | null;
  status: 'pending' | 'completed';
  orderIndex: number;
  scheduledAt: string | null;
  courtId?: number | null;
  courtName?: string | null;
  createdAt: string;
  assignedRefereeId?: number | null;
  assignedRefereeName?: string | null;
}

export interface MatchRefereeAssignResult {
  success: boolean;
  matchId: number;
  refereeId: number | null;
  refereeName: string | null;
}

export interface ImportPlayer {
  name: string;
  level: string;
  gender: string;
  phone?: string | null;
  memberId?: number | null;
}

export interface ImportTeam {
  name: string;
  level: string;
  gender: string;
  isPending: boolean;
  strength: number;
  player1: ImportPlayer;
  player2: ImportPlayer | null;
}

export interface ImportGroup {
  name: string;
  teams: ImportTeam[];
}

export interface ImportPreview {
  totalPlayers: number;
  teamCount: number;
  pendingTeamCount: number;
  groupCount: number;
  maxGroups: number;
  mode: string;
  levelSummary: Record<string, number>;
  genderSummary: Record<string, number>;
  groups: ImportGroup[];
  warnings: string[];
}

export interface ImportSaveGroupInput {
  name: string;
  teams: Array<{
    name: string;
    level: string;
    gender: string;
    isPending: boolean;
    player1: { name: string; level: string; gender: string; phone?: string | null; memberId?: number | null } | null;
    player2: { name: string; level: string; gender: string; phone?: string | null; memberId?: number | null } | null;
  }>;
}

export interface ImportSaveResult {
  success: boolean;
  createdGroups: number;
  createdTeams: number;
  pendingTeamCount: number;
  message: string;
}

export interface PublicStats {
  clubCount: number;
  memberCount: number;
  matchCount: number;
  tournamentCount: number;
  totalFundCollected: number;
  demoClubCount: number;
}

export interface PublicUpcomingTournament {
  id: number;
  name: string;
  description: string | null;
  sport: string | null;
  status: 'scheduled' | 'ongoing';
  startDate: string | null;
  endDate: string | null;
  backgroundUrl: string | null;
  clubId: number;
  clubName: string;
  clubSlug: string;
  clubLocation: string | null;
  clubRegion: string;
  clubLogoUrl: string | null;
  categories: string[];
  teamCount: number;
  matchCount: number;
  completedMatchCount: number;
}

export interface PublicConfig {
  maxTournamentGroups: number;
  maxKnockoutTeams: number;
  googleClientId: string;
  googleEnabled: boolean;
}

export interface JoinTokenCreated {
  id: number;
  token: string;
  expiresAt: string;
  expiresInMinutes: number;
}

export interface JoinTokenRow {
  id: number;
  expiresAt: string;
  revokedAt: string | null;
  createdAt: string;
  createdBy: string;
  active: boolean;
}

export interface JoinTokenVerifyResult {
  success: boolean;
  viewToken: string;
  expiresAt: string;
}

export interface AuditLogRow {
  id: number;
  actor: string;
  role: string;
  action: string;
  clubId: number | null;
  details: string | null;
  createdAt: string;
}

export interface FundReport {
  summary: {
    currentBalance: number;
    totalIncome: number;
    totalExpense: number;
    matchLossFundIncome: number;
    membershipIncome: number;
    sponsorIncome: number;
    courtExpense: number;
    shuttleExpense: number;
    drinkExpense: number;
    otherExpense: number;
  };
  weeklyStats: Record<string, { income: number; expense: number }>;
  monthlyStats: Record<string, { income: number; expense: number }>;
  quarterlyStats: Record<string, { income: number; expense: number }>;
  yearlyStats: Record<string, { income: number; expense: number }>;
  topChampions: Member[];
  topFundContributors: Member[];
  transactions: Transaction[];
}

export interface SuperClubRow extends Club {
  memberCount: number;
  matchCount: number;
  tournamentCount: number;
  totalIncome: number;
  totalExpense: number;
  balance: number;
}

export interface SuperTotals {
  clubCount: number;
  memberCount: number;
  matchCount: number;
  tournamentCount: number;
  transactionCount: number;
  totalIncome: number;
  totalExpense: number;
  balance: number;
  matchFundCollected: number;
}

export interface SuperRecentMatch {
  id: number;
  clubId: number;
  clubName: string;
  team1Name: string;
  team2Name: string;
  detailScore: string;
  winnerTeam: number;
  playedAt: string;
}

export interface SuperRecentTransaction {
  id: number;
  clubId: number;
  clubName: string;
  type: string;
  category: 'income' | 'expense';
  amount: number;
  description: string;
  date: string;
}

export interface SuperOverview {
  totals: SuperTotals;
  clubs: SuperClubRow[];
  recentMatches: SuperRecentMatch[];
  recentTransactions: SuperRecentTransaction[];
}

export interface SuperTournamentRow {
  id: number;
  clubId: number;
  clubName: string;
  clubSlug: string;
  name: string;
  sport: string | null;
  format: string;
  matchType: string;
  status: string;
  startDate: string | null;
  endDate: string | null;
  categoryCount: number;
  teamCount: number;
  matchCount: number;
  completedMatchCount: number;
  createdAt: string;
}

export type LiveScoringMode = 'points' | 'games' | 'goals';

export interface LiveRules {
  preset: string;
  sport: string;
  scoringMode: LiveScoringMode;
  pointsToWin: number | null;
  winBy: number;
  cap: number | null;
  setsToWin: number;
  allowDraw: boolean;
  scoreUnit: string;
  label: string;
}

export interface LiveState {
  periods: [number, number][];
  currentPeriod: number;
}

export interface LiveEvaluation {
  setsWon: [number, number];
  currentPeriod: number;
  current: [number, number];
  periodWinnerSide: 1 | 2 | null;
  periodSuggested: boolean;
  suggestedPeriodWinnerSide: 1 | 2 | null;
  finishSuggested: boolean;
  suggestedWinnerSide: 1 | 2 | null;
  canFinalize: boolean;
}

export interface LiveControllerInfo {
  label: string | null;
  refereeId: number | null;
  accountId: number | null;
  isAdmin: boolean;
  lastActiveAt: string | null;
  active: boolean;
}

export interface LiveHistoryEvent {
  seq: number;
  eventId: string;
  action: string;
  side: number | null;
  actorName: string;
  actorRole: string;
  actorRefereeId: number | null;
  before: LiveState;
  after: LiveState;
  undone: boolean;
  undoneBy: string | null;
  targetSeq: number | null;
  createdAt: string;
  clientTimestamp: string | null;
}

export interface LiveSnapshot {
  id: number;
  clubId: number;
  clubName: string;
  clubSlug: string;
  tournamentId: number | null;
  tournamentName: string | null;
  tournamentMatchId: number | null;
  kind: 'club' | 'tournament';
  sport: string;
  matchType: 'singles' | 'doubles';
  courtName?: string;
  title: string;
  team1Name: string;
  team2Name: string;
  status: 'live' | 'finalized' | 'cancelled';
  rules: LiveRules;
  state: LiveState;
  score: {
    team1: number;
    team2: number;
    periods: [number, number][];
    currentPeriod: number;
    setsWon: [number, number];
  };
  evaluation: LiveEvaluation;
  finalScore: string | null;
  finalWinnerSide: 1 | 2 | null;
  finalMatchId: number | null;
  publicView: boolean;
  seq: number;
  controller: LiveControllerInfo | null;
  undoAvailable: boolean;
  rulesLocked: boolean;
  history?: LiveHistoryEvent[];
  referee?: {
    id: number;
    accountId?: number;
    name: string;
    liveId: number;
    kind?: 'legacy' | 'account';
  };
  finalizedAt: string | null;
  finalizedBy: string | null;
  createdAt: string;
  updatedAt: string;
  serverTime: string;
}

export interface LiveListOut {
  liveMatches: LiveSnapshot[];
  serverTime: string;
}

export interface LiveRefereeCreated {
  id: number;
  name: string;
  token: string;
  refereeUrl: string;
  createdAt: string;
  active: boolean;
}

export interface LiveRefereeRow {
  id: number;
  name: string;
  createdAt: string;
  revokedAt: string | null;
  lastSeenAt: string | null;
  active: boolean;
  isController: boolean;
  createdBy: string | null;
}

export interface RefereeProfile {
  id: number;
  fullName: string;
  phone: string | null;
  email: string | null;
  hasPassword: boolean;
  googleLinked: boolean;
}

export interface RefereeJoinedInfo {
  tournamentId: number;
  tournamentName: string;
  joinedAt: string;
}

export interface RefereeAuthResponse {
  token: string;
  referee: RefereeProfile;
  joined: RefereeJoinedInfo | null;
}

export interface RefereeInviteInfo {
  tournamentId: number;
  tournamentName: string;
  clubId: number;
  clubName: string;
  clubSlug: string;
  sport: string;
  status: string;
  startDate: string;
  endDate: string;
  googleEnabled: boolean;
}

export interface TournamentRefereeRow {
  id: number;
  refereeId: number;
  fullName: string;
  phone: string | null;
  email: string | null;
  joinedAt: string;
  revokedAt: string | null;
  active: boolean;
}

export interface TournamentRefereeInviteAdmin {
  tournamentId: number;
  tournamentName: string;
  clubId: number;
  active: boolean;
  token: string | null;
  inviteUrl: string | null;
  createdAt: string | null;
  createdBy: string | null;
  updatedAt: string | null;
  referees: TournamentRefereeRow[];
}

export interface RefereeTournamentSummary {
  id: number;
  name: string;
  status: string;
  sport: string;
  startDate: string;
  endDate: string;
  clubId: number;
  clubName: string;
  clubSlug: string;
  joinedAt: string;
}

export interface RefereeMeOut {
  referee: RefereeProfile;
  tournaments: RefereeTournamentSummary[];
}

export interface RefereeMatchRow {
  id: number;
  categoryId?: number | null;
  categoryName?: string | null;
  groupId: number | null;
  groupName: string | null;
  stage: string;
  roundName: string;
  team1Id: number | null;
  team2Id: number | null;
  team1Name: string;
  team2Name: string;
  score: string;
  status: string;
  orderIndex: number;
  scheduledAt: string;
  courtId?: number | null;
  courtName?: string | null;
  assignedRefereeId: number | null;
  assignedRefereeName: string | null;
  assignedToMe: boolean;
  live: LiveSnapshot | null;
}

export interface RefereeWorkspaceCourt {
  id: number;
  name: string;
  orderIndex: number;
}

export interface RefereeWorkspace {
  tournament: {
    id: number;
    name: string;
    status: string;
    sport: string;
    format: string;
    matchType: string;
    startDate: string;
    endDate: string;
    clubId: number;
    clubName: string;
    clubSlug: string;
    liveRules: LiveRules;
  };
  referee: RefereeProfile;
  matches: RefereeMatchRow[];
  liveMatches: LiveSnapshot[];
  courts?: RefereeWorkspaceCourt[];
  serverTime: string;
}
