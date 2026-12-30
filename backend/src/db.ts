import { PrismaClient } from '@prisma/client';

/**
 * Prisma client. The connection pool size is controlled with `?connection_limit=` in DATABASE_URL
 * (tuned for the bid engine in P2).
 */
export function createPrisma(databaseUrl: string): PrismaClient {
  return new PrismaClient({
    datasourceUrl: databaseUrl,
    log: ['error', 'warn'],
  });
}

export type { PrismaClient };
