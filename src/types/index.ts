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
  createdAt: string;
}

export interface TournamentGroup {
  id: number;
  tournamentId: number;
  name: string;
  createdAt: string;
}

export interface TournamentTeam {
  id: number;
  tournamentId: number;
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
  createdAt: string;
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

export interface PublicConfig {
  maxTournamentGroups: number;
  maxKnockoutTeams: number;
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
