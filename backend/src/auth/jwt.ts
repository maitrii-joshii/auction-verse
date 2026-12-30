import jwt from 'jsonwebtoken';
import type { Role } from '@prisma/client';

export interface TokenClaims {
  userId: number;
  role: Role;
}

export type TokenVerifyResult =
  { ok: true; claims: TokenClaims } | { ok: false; reason: 'EXPIRED' | 'INVALID' };

/** HS256 JWT; `sub` is the user id. The role in the token is informational: the database is authoritative. */
export function signToken(
  claims: TokenClaims,
  opts: { secret: string; expiresInSec: number },
): string {
  return jwt.sign({ role: claims.role }, opts.secret, {
    algorithm: 'HS256',
    subject: String(claims.userId),
    expiresIn: opts.expiresInSec,
  });
}

export function verifyToken(token: string, secret: string): TokenVerifyResult {
  try {
    const payload = jwt.verify(token, secret, { algorithms: ['HS256'] });
    if (typeof payload === 'string' || typeof payload.sub !== 'string') {
      return { ok: false, reason: 'INVALID' };
    }
    const userId = Number(payload.sub);
    if (!Number.isInteger(userId) || userId <= 0) return { ok: false, reason: 'INVALID' };
    return { ok: true, claims: { userId, role: payload.role as Role } };
  } catch (err) {
    return { ok: false, reason: err instanceof jwt.TokenExpiredError ? 'EXPIRED' : 'INVALID' };
  }
}
