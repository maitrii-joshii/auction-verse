import fs from 'node:fs';
import pino from 'pino';
import { PrismaClient } from '@prisma/client';
import { Redis } from 'ioredis';
import { z } from 'zod';

/**
 * Automation service (post-auction emails: winner notification, invoice, seller payout summary,
 * relisting suggestion). P0 provides the running, health-checked process with working database and
 * Redis connections; the BullMQ consumers and email templates are added in P6.
 */

const env = z
  .object({
    DATABASE_URL: z.string().url(),
    REDIS_URL: z.string().url(),
    INSTANCE_ID: z.string().min(1).default('automation'),
    LOG_LEVEL: z.string().default('info'),
    SMTP_HOST: z.string().default('localhost'),
    SMTP_PORT: z.coerce.number().int().positive().default(1025),
  })
  .safeParse(
    Object.fromEntries(Object.entries(process.env).filter(([, v]) => v && v.trim() !== '')),
  );

if (!env.success) {
  console.error(
    `Invalid configuration:\n${env.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n')}`,
  );
  process.exit(1);
}

const config = env.data;
const logger = pino({
  level: config.LOG_LEVEL,
  base: { instanceId: config.INSTANCE_ID, service: 'automation' },
  timestamp: pino.stdTimeFunctions.isoTime,
});

const HEARTBEAT_FILE = '/tmp/heartbeat';

function startHeartbeat(): void {
  const beat = () => {
    try {
      const now = new Date();
      if (!fs.existsSync(HEARTBEAT_FILE)) fs.writeFileSync(HEARTBEAT_FILE, '');
      fs.utimesSync(HEARTBEAT_FILE, now, now);
    } catch {
      // Health reporting must never crash the process.
    }
  };
  beat();
  setInterval(beat, 5_000).unref();
}

async function main(): Promise<void> {
  const prisma = new PrismaClient({ datasourceUrl: config.DATABASE_URL, log: ['error', 'warn'] });
  const redis = new Redis(config.REDIS_URL);
  redis.on('error', (err: Error) => logger.error({ err: err.message }, 'redis error'));

  await prisma.$queryRaw`SELECT 1`;
  await redis.ping();
  startHeartbeat();
  logger.info(
    { smtp: `${config.SMTP_HOST}:${config.SMTP_PORT}` },
    'automation started (no consumers registered yet; added in P6)',
  );

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'automation shutting down');
    setTimeout(() => process.exit(1), 10_000).unref();
    await Promise.allSettled([prisma.$disconnect(), redis.quit()]);
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  logger.fatal({ err }, 'fatal automation startup error');
  process.exit(1);
});
