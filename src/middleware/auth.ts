import { Request, Response, NextFunction } from 'express';
import { adminAuth } from '../lib/firebase-admin.ts';
import { DecodedIdToken } from 'firebase-admin/auth';
import { verifyClubAdminToken, ClubAdminTokenPayload } from '../lib/club-auth.ts';

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
  clubAdmin?: ClubAdminTokenPayload;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized: Vui lòng đăng nhập quyền quản trị' });
  }

  const token = authHeader.split('Bearer ')[1];
  try {
    const decodedToken = await adminAuth.verifyIdToken(token);
    req.user = decodedToken;
    next();
  } catch (error) {
    console.error('Error verifying Firebase ID token:', error);
    return res.status(401).json({ error: 'Unauthorized: Phiên đăng nhập không hợp lệ hoặc đã hết hạn' });
  }
};

export const optionalAuth = async (
  req: AuthRequest,
  _res: Response,
  next: NextFunction
) => {
  const clubHeader = req.headers['x-club-token'] as string | undefined;
  if (clubHeader) {
    const clubPayload = verifyClubAdminToken(clubHeader);
    if (clubPayload) {
      req.clubAdmin = clubPayload;
    }
  }

  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.split('Bearer ')[1];
    if (token.startsWith('club.')) {
      const clubPayload = verifyClubAdminToken(token);
      if (clubPayload) {
        req.clubAdmin = clubPayload;
      }
    } else {
      try {
        const decodedToken = await adminAuth.verifyIdToken(token);
        req.user = decodedToken;
      } catch {
        // Ignore token failure for public routes
      }
    }
  }
  next();
};

export const requireClubAdmin = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  const targetClubId = parseInt(req.params.id);

  // Check x-club-token or Bearer club.* token
  const clubHeader = req.headers['x-club-token'] as string | undefined;
  const authHeader = req.headers.authorization;
  const bearerToken = authHeader && authHeader.startsWith('Bearer ') ? authHeader.split('Bearer ')[1] : undefined;

  const candidateClubToken = clubHeader || (bearerToken?.startsWith('club.') ? bearerToken : undefined);
  if (candidateClubToken) {
    const payload = verifyClubAdminToken(candidateClubToken);
    if (payload && (!targetClubId || payload.clubId === targetClubId)) {
      req.clubAdmin = payload;
      return next();
    }
  }

  // Fallback: check Firebase ID token
  if (bearerToken && !bearerToken.startsWith('club.')) {
    try {
      const decodedToken = await adminAuth.verifyIdToken(bearerToken);
      req.user = decodedToken;
      return next();
    } catch {
      // fall through to 403
    }
  }

  return res.status(403).json({ error: 'Chỉ Admin CLB mới có quyền thực hiện thao tác này. Vui lòng đăng nhập Admin!' });
};
