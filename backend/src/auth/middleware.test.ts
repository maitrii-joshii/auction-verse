import { describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import type { PrismaClient } from '@prisma/client';
import { AppError } from '../http/errors';
import { signToken } from './jwt';
import { createAuthMiddleware, type AuthUser } from './middleware';

const SECRET = 'a-sufficiently-long-secret';

function makeUser(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    id: 3,
    email: 'bidder1@auctionverse.test',
    displayName: 'Bidder-1',
    role: 'BIDDER',
    status: 'ACTIVE',
    ...overrides,
  };
}

function setup(user: AuthUser | null) {
  const prisma = {
    user: { findUnique: vi.fn().mockResolvedValue(user) },
  } as unknown as PrismaClient;
  return createAuthMiddleware({ prisma, jwtSecret: SECRET });
}

function reqWith(token?: string, user?: AuthUser): Request {
  return {
    header: (name: string) =>
      name.toLowerCase() === 'authorization' && token ? `Bearer ${token}` : undefined,
    user,
  } as unknown as Request;
}

const res = {} as Response;

async function statusOf(promise: Promise<unknown>): Promise<number | string> {
  try {
    await promise;
    return 'no error';
  } catch (err) {
    return err instanceof AppError ? err.status : 'unexpected error';
  }
}

describe('requireRole (EV-P0-10, EC-P0-09)', () => {
  const { requireRole } = setup(null);

  it('allows a user whose role is in the allowed list', () => {
    const next = vi.fn();
    requireRole('SELLER', 'ADMIN')(reqWith(undefined, makeUser({ role: 'SELLER' })), res, next);
    expect(next).toHaveBeenCalledOnce();
  });

  it('rejects a bidder on a seller-only route with 403', () => {
    const next = vi.fn();
    expect(() => requireRole('SELLER')(reqWith(undefined, makeUser()), res, next)).toThrow(
      expect.objectContaining({ status: 403, code: 'FORBIDDEN' }),
    );
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects a bidder on an admin-only route with 403', () => {
    expect(() => requireRole('ADMIN')(reqWith(undefined, makeUser()), res, vi.fn())).toThrow(
      expect.objectContaining({ status: 403 }),
    );
  });

  it('rejects an unauthenticated request with 401', () => {
    expect(() => requireRole('ADMIN')(reqWith(), res, vi.fn())).toThrow(
      expect.objectContaining({ status: 401 }),
    );
  });
});

describe('requireAuth (EV-P0-09, EV-P0-11, EC-P0-08, EC-P0-10)', () => {
  const token = signToken({ userId: 3, role: 'BIDDER' }, { secret: SECRET, expiresInSec: 600 });

  it('accepts a valid token for an active user and attaches the user', async () => {
    const user = makeUser();
    const { requireAuth } = setup(user);
    const req = reqWith(token);
    const next = vi.fn();
    await requireAuth(req, res, next);
    expect(next).toHaveBeenCalledOnce();
    expect(req.user).toEqual(user);
  });

  it('rejects a missing token with 401', async () => {
    const { requireAuth } = setup(makeUser());
    expect(await statusOf(requireAuth(reqWith(), res, vi.fn()) as Promise<unknown>)).toBe(401);
  });

  it('rejects an expired token with 401', async () => {
    const expired = signToken({ userId: 3, role: 'BIDDER' }, { secret: SECRET, expiresInSec: -60 });
    const { requireAuth } = setup(makeUser());
    expect(await statusOf(requireAuth(reqWith(expired), res, vi.fn()) as Promise<unknown>)).toBe(
      401,
    );
  });

  it('rejects a tampered token with 401', async () => {
    const tampered = token.slice(0, -3) + (token.endsWith('AAA') ? 'BBB' : 'AAA');
    const { requireAuth } = setup(makeUser());
    expect(await statusOf(requireAuth(reqWith(tampered), res, vi.fn()) as Promise<unknown>)).toBe(
      401,
    );
  });

  it('rejects a token signed with another secret with 401', async () => {
    const forged = signToken(
      { userId: 3, role: 'ADMIN' },
      { secret: 'another-long-secret-value', expiresInSec: 600 },
    );
    const { requireAuth } = setup(makeUser());
    expect(await statusOf(requireAuth(reqWith(forged), res, vi.fn()) as Promise<unknown>)).toBe(
      401,
    );
  });

  it('rejects a token for a user that no longer exists with 401', async () => {
    const { requireAuth } = setup(null);
    expect(await statusOf(requireAuth(reqWith(token), res, vi.fn()) as Promise<unknown>)).toBe(401);
  });

  it('rejects a suspended user with 403 even with a valid token', async () => {
    const { requireAuth } = setup(makeUser({ status: 'SUSPENDED' }));
    const next = vi.fn();
    expect(await statusOf(requireAuth(reqWith(token), res, next) as Promise<unknown>)).toBe(403);
    expect(next).not.toHaveBeenCalled();
  });

  it('uses the role from the database, not from the token', async () => {
    const adminToken = signToken(
      { userId: 3, role: 'ADMIN' },
      { secret: SECRET, expiresInSec: 60 },
    );
    const { requireAuth, requireRole } = setup(makeUser({ role: 'BIDDER' }));
    const req = reqWith(adminToken);
    await requireAuth(req, res, vi.fn());
    expect(() => requireRole('ADMIN')(req, res, vi.fn())).toThrow(
      expect.objectContaining({ status: 403 }),
    );
  });
});
