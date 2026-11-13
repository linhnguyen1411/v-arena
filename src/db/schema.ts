import { relations } from 'drizzle-orm';
import { boolean, integer, pgTable, serial, text, timestamp } from 'drizzle-orm/pg-core';

// Users table (synchronized from Firebase Auth)
export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name'),
  role: text('role').default('admin').notNull(), // 'superadmin' | 'admin' | 'member'
  createdAt: timestamp('created_at').defaultNow(),
});

// Clubs table (supporting multi-club expansion)
export const clubs = pgTable('clubs', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  description: text('description'),
  location: text('location'),
  phone: text('phone'),
  logoUrl: text('logo_url'),
  defaultLossFeePerPlayer: integer('default_loss_fee_per_player').default(20000).notNull(), // default 20k VND
  currency: text('currency').default('VND').notNull(),
  adminUsername: text('admin_username'),
  adminPasswordHash: text('admin_password_hash'),
  viewPasswordHash: text('view_password_hash'),
  adminUid: text('admin_uid'),
  createdAt: timestamp('created_at').defaultNow(),
});

// Members table
export const members = pgTable('members', {
  id: serial('id').primaryKey(),
  clubId: integer('club_id').references(() => clubs.id, { onDelete: 'cascade' }).notNull(),
  name: text('name').notNull(),
  nickname: text('nickname'),
  phone: text('phone'),
  avatarUrl: text('avatar_url'),
  skillLevel: text('skill_level').default('intermediate').notNull(), // 'beginner' | 'intermediate' | 'advanced' | 'pro'
  dominantHand: text('dominant_hand').default('right'), // 'left' | 'right'
  isActive: boolean('is_active').default(true).notNull(),
  totalMatches: integer('total_matches').default(0).notNull(),
  totalWins: integer('total_wins').default(0).notNull(),
  totalLosses: integer('total_losses').default(0).notNull(),
  totalFundContributed: integer('total_fund_contributed').default(0).notNull(), // Total loss fee contributed to club fund
  createdAt: timestamp('created_at').defaultNow(),
});

// Matches table (Quick entry for 1-1, 2-2, scores, and fund calculation)
export const matches = pgTable('matches', {
  id: serial('id').primaryKey(),
  clubId: integer('club_id').references(() => clubs.id, { onDelete: 'cascade' }).notNull(),
  matchType: text('match_type').notNull(), // 'singles' (1-1) or 'doubles' (2-2)
  status: text('status').default('completed').notNull(), // 'completed' | 'in_progress'

  // Team 1
  team1Player1Id: integer('team1_player1_id').references(() => members.id),
  team1Player2Id: integer('team1_player2_id').references(() => members.id),
  team1Name: text('team1_name').notNull(),

  // Team 2
  team2Player1Id: integer('team2_player1_id').references(() => members.id),
  team2Player2Id: integer('team2_player2_id').references(() => members.id),
  team2Name: text('team2_name').notNull(),

  // Scores
  setsTeam1: integer('sets_team1').default(0).notNull(),
  setsTeam2: integer('sets_team2').default(0).notNull(),
  detailScore: text('detail_score').notNull(), // e.g. "21-18, 19-21, 21-16"
  winnerTeam: integer('winner_team').notNull(), // 1 or 2

  // Fund contribution calculation
  lossFeePerPlayer: integer('loss_fee_per_player').default(20000).notNull(), // e.g. 20,000 VND per losing player
  totalFundCollected: integer('total_fund_collected').default(0).notNull(), // Singles = 20k, Doubles = 40k
  isFundPaid: boolean('is_fund_paid').default(true).notNull(), // Whether loser paid to the club fund

  note: text('note'),
  courtName: text('court_name'), // e.g. "Sân số 3"
  tournamentId: integer('tournament_id'), // optional link to tournament
  recordedBy: text('recorded_by'),
  playedAt: timestamp('played_at').defaultNow().notNull(),
  createdAt: timestamp('created_at').defaultNow(),
});

// Tournaments table
export const tournaments = pgTable('tournaments', {
  id: serial('id').primaryKey(),
  clubId: integer('club_id').references(() => clubs.id, { onDelete: 'cascade' }).notNull(),
  name: text('name').notNull(),
  description: text('description'),
  format: text('format').default('group_stage_knockout').notNull(), // 'round_robin' | 'group_stage_knockout' | 'knockout'
  matchType: text('match_type').default('doubles').notNull(), // 'singles' | 'doubles'
  status: text('status').default('ongoing').notNull(), // 'draft' | 'ongoing' | 'completed'
  prizePool: text('prize_pool'),
  championTeam: text('champion_team'),
  runnerUpTeam: text('runner_up_team'),
  thirdPlaceTeam: text('third_place_team'),
  startDate: text('start_date'),
  endDate: text('end_date'),
  rulesNote: text('rules_note'),
  createdAt: timestamp('created_at').defaultNow(),
});

// Tournament Groups (Bảng đấu e.g. Bảng A, Bảng B)
export const tournamentGroups = pgTable('tournament_groups', {
  id: serial('id').primaryKey(),
  tournamentId: integer('tournament_id').references(() => tournaments.id, { onDelete: 'cascade' }).notNull(),
  name: text('name').notNull(), // "Bảng A", "Bảng B", ...
  createdAt: timestamp('created_at').defaultNow(),
});

// Tournament Teams / Pairs registered in tournament
export const tournamentTeams = pgTable('tournament_teams', {
  id: serial('id').primaryKey(),
  tournamentId: integer('tournament_id').references(() => tournaments.id, { onDelete: 'cascade' }).notNull(),
  groupId: integer('group_id').references(() => tournamentGroups.id, { onDelete: 'set null' }),
  name: text('name').notNull(), // "Minh & Tuấn"
  player1Id: integer('player1_id').references(() => members.id),
  player2Id: integer('player2_id').references(() => members.id),
  points: integer('points').default(0).notNull(),
  matchesPlayed: integer('matches_played').default(0).notNull(),
  matchesWon: integer('matches_won').default(0).notNull(),
  matchesLost: integer('matches_lost').default(0).notNull(),
  setsWon: integer('sets_won').default(0).notNull(),
  setsLost: integer('sets_lost').default(0).notNull(),
  pointDifference: integer('point_difference').default(0).notNull(),
  rank: integer('rank').default(0).notNull(),
  createdAt: timestamp('created_at').defaultNow(),
});

// Tournament Matches (Lịch thi đấu & kết quả giải đấu)
export const tournamentMatches = pgTable('tournament_matches', {
  id: serial('id').primaryKey(),
  tournamentId: integer('tournament_id').references(() => tournaments.id, { onDelete: 'cascade' }).notNull(),
  groupId: integer('group_id').references(() => tournamentGroups.id, { onDelete: 'set null' }),
  stage: text('stage').default('group').notNull(), // 'group' | 'quarter_final' | 'semi_final' | 'final' | 'third_place'
  roundName: text('round_name').notNull(), // "Vòng bảng - Lượt 1", "Tứ kết 1", "Chung kết"
  team1Id: integer('team1_id').references(() => tournamentTeams.id, { onDelete: 'cascade' }),
  team2Id: integer('team2_id').references(() => tournamentTeams.id, { onDelete: 'cascade' }),
  score: text('score'), // e.g. "21-19, 21-17"
  winnerTeamId: integer('winner_team_id').references(() => tournamentTeams.id, { onDelete: 'set null' }),
  status: text('status').default('pending').notNull(), // 'pending' | 'completed'
  orderIndex: integer('order_index').default(0).notNull(),
  scheduledAt: text('scheduled_at'),
  createdAt: timestamp('created_at').defaultNow(),
});

// Transactions / Fund Ledger (Sổ quỹ câu lạc bộ: Thu tiền thua, thu hội phí, chi sân, chi cầu, chi nước, chi giải thưởng)
export const transactions = pgTable('transactions', {
  id: serial('id').primaryKey(),
  clubId: integer('club_id').references(() => clubs.id, { onDelete: 'cascade' }).notNull(),
  type: text('type').notNull(), // 'income_match_loss' | 'income_membership' | 'income_sponsor' | 'expense_court' | 'expense_shuttlecock' | 'expense_drinks' | 'expense_prize' | 'expense_other'
  category: text('category').notNull(), // 'income' | 'expense'
  amount: integer('amount').notNull(), // VND amount
  description: text('description').notNull(),
  relatedMatchId: integer('related_match_id').references(() => matches.id, { onDelete: 'set null' }),
  payerMemberId: integer('payer_member_id').references(() => members.id, { onDelete: 'set null' }),
  date: text('date').notNull(), // Format: YYYY-MM-DD
  recordedBy: text('recorded_by'),
  createdAt: timestamp('created_at').defaultNow(),
});

// Relations definitions
export const usersRelations = relations(users, ({}) => ({}));

export const clubsRelations = relations(clubs, ({ many }) => ({
  members: many(members),
  matches: many(matches),
  tournaments: many(tournaments),
  transactions: many(transactions),
}));

export const membersRelations = relations(members, ({ one, many }) => ({
  club: one(clubs, {
    fields: [members.clubId],
    references: [clubs.id],
  }),
  transactions: many(transactions),
}));

export const matchesRelations = relations(matches, ({ one }) => ({
  club: one(clubs, {
    fields: [matches.clubId],
    references: [clubs.id],
  }),
  team1Player1: one(members, {
    fields: [matches.team1Player1Id],
    references: [members.id],
  }),
  team1Player2: one(members, {
    fields: [matches.team1Player2Id],
    references: [members.id],
  }),
  team2Player1: one(members, {
    fields: [matches.team2Player1Id],
    references: [members.id],
  }),
  team2Player2: one(members, {
    fields: [matches.team2Player2Id],
    references: [members.id],
  }),
}));

export const tournamentsRelations = relations(tournaments, ({ one, many }) => ({
  club: one(clubs, {
    fields: [tournaments.clubId],
    references: [clubs.id],
  }),
  groups: many(tournamentGroups),
  teams: many(tournamentTeams),
  matches: many(tournamentMatches),
}));

export const tournamentGroupsRelations = relations(tournamentGroups, ({ one, many }) => ({
  tournament: one(tournaments, {
    fields: [tournamentGroups.tournamentId],
    references: [tournaments.id],
  }),
  teams: many(tournamentTeams),
  matches: many(tournamentMatches),
}));

export const tournamentTeamsRelations = relations(tournamentTeams, ({ one }) => ({
  tournament: one(tournaments, {
    fields: [tournamentTeams.tournamentId],
    references: [tournaments.id],
  }),
  group: one(tournamentGroups, {
    fields: [tournamentTeams.groupId],
    references: [tournamentGroups.id],
  }),
  player1: one(members, {
    fields: [tournamentTeams.player1Id],
    references: [members.id],
  }),
  player2: one(members, {
    fields: [tournamentTeams.player2Id],
    references: [members.id],
  }),
}));

export const tournamentMatchesRelations = relations(tournamentMatches, ({ one }) => ({
  tournament: one(tournaments, {
    fields: [tournamentMatches.tournamentId],
    references: [tournaments.id],
  }),
  group: one(tournamentGroups, {
    fields: [tournamentMatches.groupId],
    references: [tournamentGroups.id],
  }),
  team1: one(tournamentTeams, {
    fields: [tournamentMatches.team1Id],
    references: [tournamentTeams.id],
  }),
  team2: one(tournamentTeams, {
    fields: [tournamentMatches.team2Id],
    references: [tournamentTeams.id],
  }),
}));

export const transactionsRelations = relations(transactions, ({ one }) => ({
  club: one(clubs, {
    fields: [transactions.clubId],
    references: [clubs.id],
  }),
  match: one(matches, {
    fields: [transactions.relatedMatchId],
    references: [matches.id],
  }),
  payer: one(members, {
    fields: [transactions.payerMemberId],
    references: [members.id],
  }),
}));
