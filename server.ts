import express from 'express';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import dotenv from 'dotenv';
import { eq, desc, and, sql } from 'drizzle-orm';
import { db } from './src/db/index.ts';
import { 
  clubs, members, matches, tournaments, tournamentGroups, 
  tournamentTeams, tournamentMatches, transactions 
} from './src/db/schema.ts';
import { optionalAuth, requireClubAdmin, AuthRequest } from './src/middleware/auth.ts';
import { getOrCreateUser } from './src/db/users.ts';
import { hashPassword, verifyPassword, createClubAdminToken, createClubViewToken } from './src/lib/club-auth.ts';

dotenv.config();

const app = express();
app.use(express.json());

function getVietnamDateString(date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function parseYmdSafe(dateStr: string): Date {
  const parts = dateStr.split('-').map(Number);
  if (parts.length === 3 && !parts.some(Number.isNaN)) {
    return new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], 12, 0, 0));
  }
  return new Date(dateStr);
}

// Public club columns (never expose adminPasswordHash)
const publicClubFields = {
  id: clubs.id,
  name: clubs.name,
  slug: clubs.slug,
  description: clubs.description,
  location: clubs.location,
  phone: clubs.phone,
  logoUrl: clubs.logoUrl,
  defaultLossFeePerPlayer: clubs.defaultLossFeePerPlayer,
  currency: clubs.currency,
  adminUsername: clubs.adminUsername,
  adminUid: clubs.adminUid,
  createdAt: clubs.createdAt,
};

function slugifyName(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');
}

// -------------------------------------------------------------
// API ROUTES
// -------------------------------------------------------------

// 1. User sync with Firebase
app.post('/api/auth/sync', optionalAuth, async (req: AuthRequest, res) => {
  try {
    const { uid, email, displayName } = req.body;
    if (!uid || !email) {
      return res.status(400).json({ error: 'uid và email là bắt buộc' });
    }
    const user = await getOrCreateUser(uid, email, displayName);
    res.json(user);
  } catch (error: any) {
    console.error('Error syncing user:', error);
    res.status(500).json({ error: 'Lỗi đồng bộ tài khoản' });
  }
});

// 2. Clubs (Multi-club support with /ten-clb slug & Club Admin Login)
app.get('/api/clubs', async (_req, res) => {
  try {
    const allClubs = await db.select(publicClubFields).from(clubs).orderBy(clubs.id);
    res.json(allClubs);
  } catch (error: any) {
    console.error('Failed to fetch clubs:', error);
    res.status(500).json({ error: 'Không thể tải danh sách câu lạc bộ' });
  }
});

app.get('/api/clubs/slug/:slug', async (req, res) => {
  try {
    const slug = req.params.slug.toLowerCase();
    const found = await db.select(publicClubFields).from(clubs).where(eq(clubs.slug, slug));
    if (!found.length) {
      return res.status(404).json({ error: 'Không tìm thấy câu lạc bộ' });
    }
    res.json(found[0]);
  } catch (error: any) {
    console.error('Failed to fetch club by slug:', error);
    res.status(500).json({ error: 'Không thể tìm câu lạc bộ' });
  }
});

app.post('/api/clubs', optionalAuth, async (req: AuthRequest, res) => {
  try {
    const {
      name,
      slug,
      adminUsername,
      adminPassword,
      viewPassword,
      phone,
      description,
      location,
      defaultLossFeePerPlayer,
      currency,
    } = req.body;

    if (!name || !adminUsername || !adminPassword || !viewPassword || !phone) {
      return res.status(400).json({
        error: 'Vui lòng nhập đầy đủ Tên CLB, ID đăng nhập Admin, Mật khẩu Admin, Mật khẩu CLB và SĐT',
      });
    }

    if (String(viewPassword).trim() === String(adminPassword).trim()) {
      return res.status(400).json({
        error: 'Mật khẩu CLB (xem trang) và Mật khẩu Admin phải khác nhau để đảm bảo bảo mật',
      });
    }

    let cleanSlug = slugifyName(slug || name) || `clb-${Date.now()}`;
    const existingSlug = await db.select({ id: clubs.id }).from(clubs).where(eq(clubs.slug, cleanSlug));
    if (existingSlug.length > 0) {
      cleanSlug = `${cleanSlug}-${Math.floor(100 + Math.random() * 900)}`;
    }

    const passwordHash = hashPassword(String(adminPassword));
    const viewHash = hashPassword(String(viewPassword).trim());

    const newClubRows = await db.insert(clubs).values({
      name: String(name).trim(),
      slug: cleanSlug,
      phone: String(phone).trim(),
      adminUsername: String(adminUsername).trim(),
      adminPasswordHash: passwordHash,
      viewPasswordHash: viewHash,
      description: description || '',
      location: location || '',
      defaultLossFeePerPlayer: Number(defaultLossFeePerPlayer) || 20000,
      currency: currency || 'VND',
      adminUid: req.user?.uid || null,
    }).returning(publicClubFields);

    const createdClub = newClubRows[0];
    const adminToken = createClubAdminToken(createdClub.id, createdClub.adminUsername || String(adminUsername).trim());

    res.status(201).json({
      club: createdClub,
      adminToken,
    });
  } catch (error: any) {
    console.error('Failed to create club:', error);
    res.status(500).json({ error: 'Không thể tạo CLB mới' });
  }
});

// Global Admin Login by ID + Password (no club list exposed)
app.post('/api/clubs/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: 'Vui lòng nhập ID đăng nhập và mật khẩu' });
    }

    const normalizedUser = String(username).trim().toLowerCase();
    const candidates = await db
      .select()
      .from(clubs)
      .where(sql`LOWER(${clubs.adminUsername}) = ${normalizedUser}`)
      .orderBy(desc(clubs.id));

    const verifiedMatches = candidates.filter(
      (c) => c.adminPasswordHash && verifyPassword(String(password), c.adminPasswordHash)
    );

    if (verifiedMatches.length === 0) {
      return res.status(401).json({ error: 'ID đăng nhập hoặc mật khẩu Admin không đúng' });
    }

    const toPayload = (club: typeof verifiedMatches[0]) => {
      const adminToken = createClubAdminToken(club.id, club.adminUsername || normalizedUser);
      const { adminPasswordHash: _a, viewPasswordHash: _v, ...safeClub } = club;
      return { club: safeClub, adminToken };
    };

    if (verifiedMatches.length === 1) {
      return res.json(toPayload(verifiedMatches[0]));
    }

    return res.json({
      multiple: true,
      matches: verifiedMatches.map(toPayload),
    });
  } catch (error: any) {
    console.error('Global club login failed:', error);
    res.status(500).json({ error: 'Đăng nhập Admin thất bại' });
  }
});

app.post('/api/clubs/:id/login', async (req, res) => {
  try {
    const clubId = parseInt(req.params.id);
    const { username, password } = req.body;

    if (!username || !password) {
      return res.status(400).json({ error: 'Vui lòng nhập ID đăng nhập và mật khẩu' });
    }

    const found = await db.select().from(clubs).where(eq(clubs.id, clubId));
    if (!found.length) {
      return res.status(404).json({ error: 'Không tìm thấy câu lạc bộ' });
    }

    const club = found[0];
    if (!club.adminUsername || !club.adminPasswordHash) {
      return res.status(401).json({ error: 'CLB này chưa thiết lập tài khoản Admin' });
    }

    if (
      club.adminUsername.toLowerCase() !== String(username).trim().toLowerCase() ||
      !verifyPassword(String(password), club.adminPasswordHash)
    ) {
      return res.status(401).json({ error: 'ID đăng nhập hoặc mật khẩu Admin không đúng' });
    }

    const adminToken = createClubAdminToken(club.id, club.adminUsername);
    const { adminPasswordHash: _a, viewPasswordHash: _v, ...safeClub } = club;

    res.json({
      club: safeClub,
      adminToken,
    });
  } catch (error: any) {
    console.error('Club login failed:', error);
    res.status(500).json({ error: 'Đăng nhập Admin thất bại' });
  }
});

// Verify club view password by slug (from Homepage without listing clubs)
app.post('/api/clubs/verify-view', async (req, res) => {
  try {
    const { slug, password } = req.body;
    const cleanSlug = String(slug || '').replace(/^\/+|\/+$/g, '').trim().toLowerCase();
    if (!cleanSlug || !password) {
      return res.status(400).json({ error: 'Vui lòng nhập đường dẫn /ten-clb và mật khẩu CLB' });
    }

    const found = await db.select().from(clubs).where(eq(clubs.slug, cleanSlug));
    if (!found.length) {
      return res.status(404).json({ error: `Không tìm thấy CLB /${cleanSlug}` });
    }

    const club = found[0];
    if (!club.viewPasswordHash) {
      return res.status(403).json({
        error: 'CLB này chưa thiết lập mật khẩu xem. Vui lòng đăng nhập bằng tài khoản Admin.',
      });
    }

    if (!verifyPassword(String(password), club.viewPasswordHash)) {
      return res.status(401).json({ error: 'Mật khẩu câu lạc bộ không chính xác' });
    }

    const viewToken = createClubViewToken(club.id);
    const { adminPasswordHash: _a, viewPasswordHash: _v, ...safeClub } = club;
    res.json({ success: true, club: safeClub, viewToken });
  } catch (error: any) {
    console.error('Club view verification by slug failed:', error);
    res.status(500).json({ error: 'Không thể xác thực mật khẩu CLB' });
  }
});

// Verify club password (strictly separate from admin password) for view-only access when entering /ten-clb
app.post('/api/clubs/:id/verify-view', async (req, res) => {
  try {
    const clubId = parseInt(req.params.id);
    const { password } = req.body;

    if (!password) {
      return res.status(400).json({ error: 'Vui lòng nhập mật khẩu câu lạc bộ' });
    }

    const found = await db.select().from(clubs).where(eq(clubs.id, clubId));
    if (!found.length) {
      return res.status(404).json({ error: 'Không tìm thấy câu lạc bộ' });
    }

    const club = found[0];
    if (!club.viewPasswordHash) {
      return res.status(403).json({
        error: 'CLB này chưa thiết lập mật khẩu xem. Vui lòng đăng nhập Admin để cài đặt mật khẩu CLB.',
      });
    }

    if (!verifyPassword(String(password), club.viewPasswordHash)) {
      return res.status(401).json({ error: 'Mật khẩu câu lạc bộ không chính xác' });
    }

    const viewToken = createClubViewToken(club.id);
    res.json({ success: true, viewToken });
  } catch (error: any) {
    console.error('Club view verification failed:', error);
    res.status(500).json({ error: 'Không thể xác thực mật khẩu CLB' });
  }
});

app.put('/api/clubs/:id', requireClubAdmin, async (req: AuthRequest, res) => {
  try {
    const clubId = parseInt(req.params.id);
    const { name, description, location, phone, defaultLossFeePerPlayer, viewPassword } = req.body;

    const updateValues: Record<string, any> = {
      name,
      description,
      location,
      phone,
      defaultLossFeePerPlayer: Number(defaultLossFeePerPlayer),
    };

    if (viewPassword && String(viewPassword).trim()) {
      const pw = String(viewPassword).trim();
      const existing = await db.select({ adminPasswordHash: clubs.adminPasswordHash }).from(clubs).where(eq(clubs.id, clubId));
      if (existing[0]?.adminPasswordHash && verifyPassword(pw, existing[0].adminPasswordHash)) {
        return res.status(400).json({ error: 'Mật khẩu CLB phải khác mật khẩu Admin' });
      }
      updateValues.viewPasswordHash = hashPassword(pw);
    }

    const updated = await db.update(clubs)
      .set(updateValues)
      .where(eq(clubs.id, clubId))
      .returning(publicClubFields);

    res.json(updated[0]);
  } catch (error: any) {
    console.error('Failed to update club:', error);
    res.status(500).json({ error: 'Không thể cập nhật thông tin CLB' });
  }
});

// 3. Members
app.get('/api/clubs/:id/members', async (req, res) => {
  try {
    const clubId = parseInt(req.params.id);
    const clubMembers = await db.select()
      .from(members)
      .where(eq(members.clubId, clubId))
      .orderBy(desc(members.totalWins));
    res.json(clubMembers);
  } catch (error: any) {
    console.error('Failed to fetch members:', error);
    res.status(500).json({ error: 'Không thể tải danh sách thành viên' });
  }
});

app.post('/api/clubs/:id/members', optionalAuth, async (req: AuthRequest, res) => {
  try {
    const clubId = parseInt(req.params.id);
    const { name, nickname, phone, skillLevel, dominantHand } = req.body;
    if (!name) {
      return res.status(400).json({ error: 'Họ và tên thành viên là bắt buộc' });
    }

    const newMember = await db.insert(members).values({
      clubId,
      name,
      nickname: nickname || '',
      phone: phone || '',
      skillLevel: skillLevel || 'intermediate',
      dominantHand: dominantHand || 'right',
      isActive: true,
    }).returning();

    res.status(201).json(newMember[0]);
  } catch (error: any) {
    console.error('Failed to add member:', error);
    res.status(500).json({ error: 'Không thể thêm thành viên' });
  }
});

app.put('/api/clubs/:id/members/:memberId', requireClubAdmin, async (req: AuthRequest, res) => {
  try {
    const memberId = parseInt(req.params.memberId);
    const { name, nickname, phone, skillLevel, dominantHand, isActive } = req.body;

    const updated = await db.update(members)
      .set({
        name,
        nickname,
        phone,
        skillLevel,
        dominantHand,
        isActive: isActive !== undefined ? Boolean(isActive) : true,
      })
      .where(eq(members.id, memberId))
      .returning();

    res.json(updated[0]);
  } catch (error: any) {
    console.error('Failed to update member:', error);
    res.status(500).json({ error: 'Không thể cập nhật thành viên' });
  }
});

// 4. Quick Match Entry & Matches History (Single match 1 ván quyết định, không tính SET)
app.get('/api/clubs/:id/matches', async (req, res) => {
  try {
    const clubId = parseInt(req.params.id);
    const clubMatches = await db.select()
      .from(matches)
      .where(eq(matches.clubId, clubId))
      .orderBy(desc(matches.playedAt))
      .limit(50);
    res.json(clubMatches);
  } catch (error: any) {
    console.error('Failed to fetch matches:', error);
    res.status(500).json({ error: 'Không thể tải lịch sử trận đấu' });
  }
});

app.post('/api/clubs/:id/matches', optionalAuth, async (req: AuthRequest, res) => {
  try {
    const clubId = parseInt(req.params.id);
    const {
      matchType, // 'singles' | 'doubles'
      team1Player1Id,
      team1Player2Id,
      team1Name,
      team2Player1Id,
      team2Player2Id,
      team2Name,
      detailScore,
      winnerTeam, // 1 | 2
      lossFeePerPlayer,
      note,
    } = req.body;

    if (!matchType || !winnerTeam || !detailScore) {
      return res.status(400).json({ error: 'Vui lòng điền đủ thể thức, tỉ số và đội thắng' });
    }

    const feePerPlayer = Number(lossFeePerPlayer) >= 0 ? Number(lossFeePerPlayer) : 20000;
    const loserCount = matchType === 'singles' ? 1 : 2;
    const totalFundCollected = loserCount * feePerPlayer;

    // 1. Insert Match (1 trận quyết định, không chia set)
    const newMatch = await db.insert(matches).values({
      clubId,
      matchType,
      status: 'completed',
      team1Player1Id: team1Player1Id ? Number(team1Player1Id) : null,
      team1Player2Id: team1Player2Id ? Number(team1Player2Id) : null,
      team1Name: team1Name || 'Đội 1',
      team2Player1Id: team2Player1Id ? Number(team2Player1Id) : null,
      team2Player2Id: team2Player2Id ? Number(team2Player2Id) : null,
      team2Name: team2Name || 'Đội 2',
      setsTeam1: Number(winnerTeam) === 1 ? 1 : 0,
      setsTeam2: Number(winnerTeam) === 2 ? 1 : 0,
      detailScore,
      winnerTeam: Number(winnerTeam),
      lossFeePerPlayer: feePerPlayer,
      totalFundCollected,
      isFundPaid: true,
      courtName: '',
      note: note || '',
      recordedBy: req.clubAdmin?.username || req.user?.email || '',
      playedAt: new Date(),
    }).returning();

    const createdMatch = newMatch[0];

    // 2. Identify winning and losing players to update stats and fund contributions
    const winningPlayerIds: number[] = [];
    const losingPlayerIds: number[] = [];

    if (Number(winnerTeam) === 1) {
      if (team1Player1Id) winningPlayerIds.push(Number(team1Player1Id));
      if (team1Player2Id) winningPlayerIds.push(Number(team1Player2Id));
      if (team2Player1Id) losingPlayerIds.push(Number(team2Player1Id));
      if (team2Player2Id) losingPlayerIds.push(Number(team2Player2Id));
    } else {
      if (team2Player1Id) winningPlayerIds.push(Number(team2Player1Id));
      if (team2Player2Id) winningPlayerIds.push(Number(team2Player2Id));
      if (team1Player1Id) losingPlayerIds.push(Number(team1Player1Id));
      if (team1Player2Id) losingPlayerIds.push(Number(team1Player2Id));
    }

    for (const pId of winningPlayerIds) {
      await db.update(members)
        .set({
          totalMatches: sql`${members.totalMatches} + 1`,
          totalWins: sql`${members.totalWins} + 1`,
        })
        .where(eq(members.id, pId));
    }

    for (const pId of losingPlayerIds) {
      await db.update(members)
        .set({
          totalMatches: sql`${members.totalMatches} + 1`,
          totalLosses: sql`${members.totalLosses} + 1`,
          totalFundContributed: sql`${members.totalFundContributed} + ${feePerPlayer}`,
        })
        .where(eq(members.id, pId));
    }

    // 3. Automatically record transaction into fund ledger
    if (totalFundCollected > 0) {
      const losingTeamName = Number(winnerTeam) === 1 ? team2Name : team1Name;
      const today = getVietnamDateString();
      await db.insert(transactions).values({
        clubId,
        type: 'income_match_loss',
        category: 'income',
        amount: totalFundCollected,
        description: `Tiền phạt thua trận: ${losingTeamName} (${feePerPlayer.toLocaleString('vi-VN')}đ x ${loserCount}) - Tỉ số: ${detailScore}`,
        relatedMatchId: createdMatch.id,
        payerMemberId: losingPlayerIds[0] || null,
        date: today,
        recordedBy: 'Tự động',
      });
    }

    res.status(201).json(createdMatch);
  } catch (error: any) {
    console.error('Failed to record match:', error);
    res.status(500).json({ error: 'Không thể ghi nhận kết quả trận đấu' });
  }
});

// Delete match - CHỈ ADMIN MỚI CÓ QUYỀN XÓA
app.delete('/api/clubs/:id/matches/:matchId', requireClubAdmin, async (req: AuthRequest, res) => {
  try {
    const clubId = parseInt(req.params.id);
    const matchId = parseInt(req.params.matchId);

    const existing = await db.select().from(matches).where(and(eq(matches.id, matchId), eq(matches.clubId, clubId)));
    if (!existing.length) {
      return res.status(404).json({ error: 'Không tìm thấy trận đấu' });
    }

    const m = existing[0];
    const winningPlayerIds: number[] = [];
    const losingPlayerIds: number[] = [];

    if (m.winnerTeam === 1) {
      if (m.team1Player1Id) winningPlayerIds.push(m.team1Player1Id);
      if (m.team1Player2Id) winningPlayerIds.push(m.team1Player2Id);
      if (m.team2Player1Id) losingPlayerIds.push(m.team2Player1Id);
      if (m.team2Player2Id) losingPlayerIds.push(m.team2Player2Id);
    } else {
      if (m.team2Player1Id) winningPlayerIds.push(m.team2Player1Id);
      if (m.team2Player2Id) winningPlayerIds.push(m.team2Player2Id);
      if (m.team1Player1Id) losingPlayerIds.push(m.team1Player1Id);
      if (m.team1Player2Id) losingPlayerIds.push(m.team1Player2Id);
    }

    for (const pId of winningPlayerIds) {
      await db.update(members)
        .set({
          totalMatches: sql`GREATEST(0, ${members.totalMatches} - 1)`,
          totalWins: sql`GREATEST(0, ${members.totalWins} - 1)`,
        })
        .where(eq(members.id, pId));
    }

    for (const pId of losingPlayerIds) {
      await db.update(members)
        .set({
          totalMatches: sql`GREATEST(0, ${members.totalMatches} - 1)`,
          totalLosses: sql`GREATEST(0, ${members.totalLosses} - 1)`,
          totalFundContributed: sql`GREATEST(0, ${members.totalFundContributed} - ${m.lossFeePerPlayer})`,
        })
        .where(eq(members.id, pId));
    }

    await db.delete(transactions).where(eq(transactions.relatedMatchId, matchId));
    await db.delete(matches).where(and(eq(matches.id, matchId), eq(matches.clubId, clubId)));

    res.json({ success: true, message: 'Đã xóa trận đấu' });
  } catch (error: any) {
    console.error('Failed to delete match:', error);
    res.status(500).json({ error: 'Không thể xóa trận đấu' });
  }
});

// 5. Fund Ledger, Revenue/Expense Report
app.get('/api/clubs/:id/fund-report', async (req, res) => {
  try {
    const clubId = parseInt(req.params.id);
    const allTxs = await db.select()
      .from(transactions)
      .where(eq(transactions.clubId, clubId))
      .orderBy(desc(transactions.date), desc(transactions.id));

    let totalIncome = 0;
    let totalExpense = 0;
    let matchLossFundIncome = 0;
    let membershipIncome = 0;
    let sponsorIncome = 0;
    let courtExpense = 0;
    let shuttleExpense = 0;
    let drinkExpense = 0;
    let otherExpense = 0;

    const weeklyStats: Record<string, { income: number; expense: number }> = {};
    const monthlyStats: Record<string, { income: number; expense: number }> = {};
    const quarterlyStats: Record<string, { income: number; expense: number }> = {};
    const yearlyStats: Record<string, { income: number; expense: number }> = {};

    for (const tx of allTxs) {
      const amt = tx.amount;
      const dateStr = tx.date;
      const date = parseYmdSafe(dateStr);

      const year = date.getUTCFullYear();
      const month = date.getUTCMonth();
      const oneJan = new Date(Date.UTC(year, 0, 1));
      const numberOfDays = Math.floor((date.getTime() - oneJan.getTime()) / (24 * 60 * 60 * 1000));
      const weekNum = Math.ceil((oneJan.getUTCDay() + 1 + numberOfDays) / 7);
      const weekKey = `Tuần ${weekNum}/${year}`;
      const monthKey = `T${month + 1}/${year}`;
      const quarter = Math.floor(month / 3) + 1;
      const quarterKey = `Quý ${quarter}/${year}`;
      const yearKey = `Năm ${year}`;

      if (!weeklyStats[weekKey]) weeklyStats[weekKey] = { income: 0, expense: 0 };
      if (!monthlyStats[monthKey]) monthlyStats[monthKey] = { income: 0, expense: 0 };
      if (!quarterlyStats[quarterKey]) quarterlyStats[quarterKey] = { income: 0, expense: 0 };
      if (!yearlyStats[yearKey]) yearlyStats[yearKey] = { income: 0, expense: 0 };

      if (tx.category === 'income') {
        totalIncome += amt;
        weeklyStats[weekKey].income += amt;
        monthlyStats[monthKey].income += amt;
        quarterlyStats[quarterKey].income += amt;
        yearlyStats[yearKey].income += amt;

        if (tx.type === 'income_match_loss') matchLossFundIncome += amt;
        else if (tx.type === 'income_membership') membershipIncome += amt;
        else sponsorIncome += amt;
      } else {
        totalExpense += amt;
        weeklyStats[weekKey].expense += amt;
        monthlyStats[monthKey].expense += amt;
        quarterlyStats[quarterKey].expense += amt;
        yearlyStats[yearKey].expense += amt;

        if (tx.type === 'expense_court') courtExpense += amt;
        else if (tx.type === 'expense_shuttlecock') shuttleExpense += amt;
        else if (tx.type === 'expense_drinks') drinkExpense += amt;
        else otherExpense += amt;
      }
    }

    const currentBalance = totalIncome - totalExpense;

    const topChampions = await db.select()
      .from(members)
      .where(and(eq(members.clubId, clubId), eq(members.isActive, true)))
      .orderBy(desc(members.totalWins))
      .limit(5);

    const topFundContributors = await db.select()
      .from(members)
      .where(and(eq(members.clubId, clubId), eq(members.isActive, true)))
      .orderBy(desc(members.totalFundContributed))
      .limit(5);

    res.json({
      summary: {
        currentBalance,
        totalIncome,
        totalExpense,
        matchLossFundIncome,
        membershipIncome,
        sponsorIncome,
        courtExpense,
        shuttleExpense,
        drinkExpense,
        otherExpense,
      },
      weeklyStats,
      monthlyStats,
      quarterlyStats,
      yearlyStats,
      topChampions,
      topFundContributors,
      transactions: allTxs,
    });
  } catch (error: any) {
    console.error('Failed to generate fund report:', error);
    res.status(500).json({ error: 'Không thể tính toán báo cáo quỹ' });
  }
});

// Manual transaction add
app.post('/api/clubs/:id/transactions', requireClubAdmin, async (req: AuthRequest, res) => {
  try {
    const clubId = parseInt(req.params.id);
    const { type, category, amount, description, date, recordedBy } = req.body;
    if (!type || !category || !amount || !description) {
      return res.status(400).json({ error: 'Vui lòng điền đủ thông tin giao dịch quỹ' });
    }

    const newTx = await db.insert(transactions).values({
      clubId,
      type,
      category,
      amount: Number(amount),
      description,
      date: date || getVietnamDateString(),
      recordedBy: recordedBy || req.clubAdmin?.username || req.user?.email || 'Admin CLB',
    }).returning();

    res.status(201).json(newTx[0]);
  } catch (error: any) {
    console.error('Failed to record transaction:', error);
    res.status(500).json({ error: 'Không thể thêm giao dịch quỹ' });
  }
});

// Delete transaction - CHỈ ADMIN MỚI CÓ QUYỀN XÓA
app.delete('/api/clubs/:id/transactions/:txId', requireClubAdmin, async (req: AuthRequest, res) => {
  try {
    const clubId = parseInt(req.params.id);
    const txId = parseInt(req.params.txId);
    await db.delete(transactions).where(and(eq(transactions.id, txId), eq(transactions.clubId, clubId)));
    res.json({ success: true, message: 'Đã xóa giao dịch' });
  } catch (error: any) {
    console.error('Failed to delete transaction:', error);
    res.status(500).json({ error: 'Không thể xóa giao dịch quỹ' });
  }
});

// 6. Tournaments & Group Stages
app.get('/api/clubs/:id/tournaments', async (req, res) => {
  try {
    const clubId = parseInt(req.params.id);
    const tourneys = await db.select()
      .from(tournaments)
      .where(eq(tournaments.clubId, clubId))
      .orderBy(desc(tournaments.id));
    res.json(tourneys);
  } catch (error: any) {
    console.error('Failed to fetch tournaments:', error);
    res.status(500).json({ error: 'Không thể tải danh sách giải đấu' });
  }
});

app.get('/api/tournaments/:id', async (req, res) => {
  try {
    const tournamentId = parseInt(req.params.id);
    const tourney = await db.select().from(tournaments).where(eq(tournaments.id, tournamentId));
    if (!tourney.length) {
      return res.status(404).json({ error: 'Không tìm thấy giải đấu' });
    }

    const groups = await db.select().from(tournamentGroups).where(eq(tournamentGroups.tournamentId, tournamentId));
    const teams = await db.select().from(tournamentTeams).where(eq(tournamentTeams.tournamentId, tournamentId)).orderBy(desc(tournamentTeams.points), desc(tournamentTeams.pointDifference));
    const tourneyMatches = await db.select().from(tournamentMatches).where(eq(tournamentMatches.tournamentId, tournamentId)).orderBy(tournamentMatches.orderIndex);

    res.json({
      tournament: tourney[0],
      groups,
      teams,
      matches: tourneyMatches,
    });
  } catch (error: any) {
    console.error('Failed to fetch tournament detail:', error);
    res.status(500).json({ error: 'Không thể tải chi tiết giải đấu' });
  }
});

app.post('/api/clubs/:id/tournaments', requireClubAdmin, async (req: AuthRequest, res) => {
  try {
    const clubId = parseInt(req.params.id);
    const { name, description, format, matchType, prizePool, startDate, endDate, rulesNote, groupCount } = req.body;

    if (!name) {
      return res.status(400).json({ error: 'Tên giải đấu là bắt buộc' });
    }

    const createdTourney = await db.insert(tournaments).values({
      clubId,
      name,
      description: description || '',
      format: format || 'group_stage_knockout',
      matchType: matchType || 'doubles',
      status: 'ongoing',
      prizePool: prizePool || 'Cúp vô địch + Tiền thưởng',
      startDate: startDate || getVietnamDateString(),
      endDate: endDate || '',
      rulesNote: rulesNote || 'Thi đấu 1 trận quyết định (21 điểm).',
      championTeam: 'Chờ xác định',
      runnerUpTeam: 'Chờ xác định',
    }).returning();

    const tourneyId = createdTourney[0].id;
    const numGroups = Number(groupCount) || 2;
    const groupLetters = ['A', 'B', 'C', 'D', 'E', 'F'];

    for (let i = 0; i < Math.min(numGroups, groupLetters.length); i++) {
      await db.insert(tournamentGroups).values({
        tournamentId: tourneyId,
        name: `Bảng ${groupLetters[i]}`,
      });
    }

    res.status(201).json(createdTourney[0]);
  } catch (error: any) {
    console.error('Failed to create tournament:', error);
    res.status(500).json({ error: 'Không thể tạo giải đấu mới' });
  }
});

app.post('/api/tournaments/:id/teams', optionalAuth, async (req: AuthRequest, res) => {
  try {
    const tournamentId = parseInt(req.params.id);
    const { name, groupId, player1Id, player2Id } = req.body;

    if (!name) {
      return res.status(400).json({ error: 'Tên đội/cặp đấu là bắt buộc' });
    }

    const newTeam = await db.insert(tournamentTeams).values({
      tournamentId,
      groupId: groupId ? Number(groupId) : null,
      name,
      player1Id: player1Id ? Number(player1Id) : null,
      player2Id: player2Id ? Number(player2Id) : null,
      points: 0,
      matchesPlayed: 0,
      matchesWon: 0,
      matchesLost: 0,
      setsWon: 0,
      setsLost: 0,
      pointDifference: 0,
      rank: 0,
    }).returning();

    res.status(201).json(newTeam[0]);
  } catch (error: any) {
    console.error('Failed to add tournament team:', error);
    res.status(500).json({ error: 'Không thể thêm đội vào giải đấu' });
  }
});

app.post('/api/tournaments/:id/matches', optionalAuth, async (req: AuthRequest, res) => {
  try {
    const tournamentId = parseInt(req.params.id);
    const { groupId, stage, roundName, team1Id, team2Id, scheduledAt, orderIndex } = req.body;

    const newMatch = await db.insert(tournamentMatches).values({
      tournamentId,
      groupId: groupId ? Number(groupId) : null,
      stage: stage || 'group',
      roundName: roundName || 'Vòng bảng',
      team1Id: team1Id ? Number(team1Id) : null,
      team2Id: team2Id ? Number(team2Id) : null,
      score: 'Chưa đấu',
      status: 'pending',
      scheduledAt: scheduledAt || '',
      orderIndex: Number(orderIndex) || 0,
    }).returning();

    res.status(201).json(newMatch[0]);
  } catch (error: any) {
    console.error('Failed to create tournament match:', error);
    res.status(500).json({ error: 'Không thể tạo lịch trận giải đấu' });
  }
});

app.put('/api/tournaments/:id/matches/:matchId', optionalAuth, async (req: AuthRequest, res) => {
  try {
    const matchId = parseInt(req.params.matchId);
    const { score, winnerTeamId, pointsDiff } = req.body;

    const existingMatch = await db.select().from(tournamentMatches).where(eq(tournamentMatches.id, matchId));
    if (!existingMatch.length) {
      return res.status(404).json({ error: 'Không tìm thấy trận đấu' });
    }

    const tMatch = existingMatch[0];

    const updated = await db.update(tournamentMatches)
      .set({
        score,
        winnerTeamId: winnerTeamId ? Number(winnerTeamId) : null,
        status: 'completed',
      })
      .where(eq(tournamentMatches.id, matchId))
      .returning();

    if (tMatch.team1Id && tMatch.team2Id && winnerTeamId) {
      const isTeam1Winner = Number(winnerTeamId) === tMatch.team1Id;
      const diff = Number(pointsDiff) || 0;

      await db.update(tournamentTeams)
        .set({
          matchesPlayed: sql`${tournamentTeams.matchesPlayed} + 1`,
          matchesWon: sql`${tournamentTeams.matchesWon} + ${isTeam1Winner ? 1 : 0}`,
          matchesLost: sql`${tournamentTeams.matchesLost} + ${isTeam1Winner ? 0 : 1}`,
          points: sql`${tournamentTeams.points} + ${isTeam1Winner ? 3 : 1}`,
          pointDifference: sql`${tournamentTeams.pointDifference} + ${isTeam1Winner ? diff : -diff}`,
        })
        .where(eq(tournamentTeams.id, tMatch.team1Id));

      await db.update(tournamentTeams)
        .set({
          matchesPlayed: sql`${tournamentTeams.matchesPlayed} + 1`,
          matchesWon: sql`${tournamentTeams.matchesWon} + ${!isTeam1Winner ? 1 : 0}`,
          matchesLost: sql`${tournamentTeams.matchesLost} + ${!isTeam1Winner ? 0 : 1}`,
          points: sql`${tournamentTeams.points} + ${!isTeam1Winner ? 3 : 1}`,
          pointDifference: sql`${tournamentTeams.pointDifference} + ${!isTeam1Winner ? diff : -diff}`,
        })
        .where(eq(tournamentTeams.id, tMatch.team2Id));
    }

    res.json(updated[0]);
  } catch (error: any) {
    console.error('Failed to update tournament match:', error);
    res.status(500).json({ error: 'Không thể cập nhật kết quả trận đấu' });
  }
});

app.put('/api/tournaments/:id/podium', optionalAuth, async (req: AuthRequest, res) => {
  try {
    const tournamentId = parseInt(req.params.id);
    const { championTeam, runnerUpTeam, thirdPlaceTeam, status } = req.body;

    const updated = await db.update(tournaments)
      .set({
        championTeam,
        runnerUpTeam,
        thirdPlaceTeam,
        status: status || 'completed',
      })
      .where(eq(tournaments.id, tournamentId))
      .returning();

    res.json(updated[0]);
  } catch (error: any) {
    console.error('Failed to update tournament podium:', error);
    res.status(500).json({ error: 'Không thể cập nhật bục vinh danh giải đấu' });
  }
});

// -------------------------------------------------------------
// VITE SPA DEV SERVER MIDDLEWARE & SLUG ROUTING
// -------------------------------------------------------------
async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static('dist'));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve('dist/index.html'));
    });
  }

  const PORT = 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`V-Badminton Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
});
