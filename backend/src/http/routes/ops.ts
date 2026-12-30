import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';
import type { Redis } from 'ioredis';

/**
 * Ops endpoints (§6.1):
 * - GET /api/health  liveness + dependency check; reports which instance answered.
 * - GET /api/time    server clock (ms since epoch) for the clock-sync demo (§7.3).
 */
export function createOpsRouter(deps: {
  instanceId: string;
  prisma: PrismaClient;
  redis: Redis;
}): Router {
  const router = Router();

  router.get('/health', async (_req, res) => {
    const checks = { database: false, redis: false };
    try {
      await deps.prisma.$queryRaw`SELECT 1`;
      checks.database = true;
    } catch {
      checks.database = false;
    }
    try {
      checks.redis = (await deps.redis.ping()) === 'PONG';
    } catch {
      checks.redis = false;
    }
    const ok = checks.database && checks.redis;
    res.status(ok ? 200 : 503).json({
      status: ok ? 'ok' : 'degraded',
      instanceId: deps.instanceId,
      checks,
      serverNow: Date.now(),
    });
  });

  router.get('/time', (_req, res) => {
    res.json({ serverNow: Date.now(), instanceId: deps.instanceId });
  });

  return router;
}
