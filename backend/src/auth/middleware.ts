import type { RequestHandler } from 'express';
import type { PrismaClient, Role, UserStatus } from '@prisma/client';
import { AppError } from '../http/errors';
import { verifyToken } from './jwt';

export interface AuthUser {
  id: number;
  email: string;
  displayName: string;
  role: Role;
  status: UserStatus;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

/**
 * - requireAuth: valid JWT (401 otherwise) and the user must still exist and be ACTIVE
 *   (suspended users are rejected with 403 ACCOUNT_SUSPENDED, EC-P0-10).
 * - requireRole: the authenticated user's role (read from the database, not from the token) must
 *   be one of the allowed roles (403 otherwise).
 */
export function createAuthMiddleware(deps: { prisma: PrismaClient; jwtSecret: string }) {
  const requireAuth: RequestHandler = async (req, _res, next) => {
    const header = req.header('authorization');
    const match = header ? /^Bearer\s+(.+)$/i.exec(header) : null;
    if (!match) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');

    const result = verifyToken(match[1], deps.jwtSecret);
    if (!result.ok) {
      throw new AppError(
        401,
        result.reason === 'EXPIRED' ? 'TOKEN_EXPIRED' : 'UNAUTHENTICATED',
        'Authentication required',
      );
    }

    const user = await deps.prisma.user.findUnique({
      where: { id: result.claims.userId },
      select: { id: true, email: true, displayName: true, role: true, status: true },
    });
    if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
    if (user.status === 'SUSPENDED') {
      throw new AppError(403, 'ACCOUNT_SUSPENDED', 'This account is suspended');
    }

    req.user = user;
    next();
  };

  const requireRole =
    (...roles: Role[]): RequestHandler =>
    (req, _res, next) => {
      if (!req.user) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
      if (!roles.includes(req.user.role)) {
        throw new AppError(403, 'FORBIDDEN', 'You do not have access to this resource');
      }
      next();
    };

  return { requireAuth, requireRole };
}

export type AuthMiddleware = ReturnType<typeof createAuthMiddleware>;
