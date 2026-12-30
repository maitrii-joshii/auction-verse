import { Router } from 'express';
import { z } from 'zod';
import type { PrismaClient } from '@prisma/client';
import { AppError } from '../errors';
import { DUMMY_PASSWORD_HASH, verifyPassword } from '../../auth/password';
import { signToken } from '../../auth/jwt';
import type { AuthMiddleware } from '../../auth/middleware';

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(200),
});

const INVALID_CREDENTIALS = 'Invalid email or password';

/**
 * - POST /api/auth/login  email + password -> JWT. Wrong password and unknown email return the same
 *   401 body (EC-P0-07).
 * - GET  /api/me          current user (any authenticated, non-suspended role).
 */
export function createAuthRouter(deps: {
  prisma: PrismaClient;
  auth: AuthMiddleware;
  jwt: { secret: string; expiresInSec: number };
}): Router {
  const router = Router();

  router.post('/auth/login', async (req, res) => {
    const { email, password } = loginSchema.parse(req.body);

    const user = await deps.prisma.user.findUnique({ where: { email } });
    // Always run one bcrypt comparison so timing does not reveal whether the email exists.
    const passwordOk = await verifyPassword(password, user?.passwordHash ?? DUMMY_PASSWORD_HASH);
    if (!user || !passwordOk) throw new AppError(401, 'INVALID_CREDENTIALS', INVALID_CREDENTIALS);

    if (user.status === 'SUSPENDED') {
      throw new AppError(403, 'ACCOUNT_SUSPENDED', 'This account is suspended');
    }

    const token = signToken({ userId: user.id, role: user.role }, deps.jwt);
    res.json({
      token,
      expiresInSec: deps.jwt.expiresInSec,
      user: {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        role: user.role,
      },
    });
  });

  router.get('/me', deps.auth.requireAuth, (req, res) => {
    const { id, email, displayName, role, status } = req.user!;
    res.json({ user: { id, email, displayName, role, status } });
  });

  return router;
}
