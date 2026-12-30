import type { PrismaClient, Role, UserStatus } from '@prisma/client';
import type { Socket } from 'socket.io';
import { verifyToken } from '../auth/jwt';

export interface SocketUser {
  id: number;
  role: Role;
  status: UserStatus;
  displayName: string;
}

declare module 'socket.io' {
  interface SocketData {
    user: SocketUser;
  }
}

/**
 * Handshake middleware: refuses the connection without a valid JWT of an existing, active user
 * (EC-P2-09, §10). The token comes from the handshake `auth` object.
 */
export function createHandshakeAuth(deps: { prisma: PrismaClient; jwtSecret: string }) {
  return async (socket: Socket, next: (err?: Error) => void): Promise<void> => {
    try {
      const token = (socket.handshake.auth as { token?: unknown } | undefined)?.token;
      if (typeof token !== 'string') return next(new Error('UNAUTHENTICATED'));
      const verified = verifyToken(token, deps.jwtSecret);
      if (!verified.ok) return next(new Error('UNAUTHENTICATED'));
      const user = await deps.prisma.user.findUnique({
        where: { id: verified.claims.userId },
        select: { id: true, role: true, status: true, displayName: true },
      });
      if (!user) return next(new Error('UNAUTHENTICATED'));
      if (user.status === 'SUSPENDED') return next(new Error('ACCOUNT_SUSPENDED'));
      socket.data.user = user;
      next();
    } catch {
      next(new Error('UNAUTHENTICATED'));
    }
  };
}
