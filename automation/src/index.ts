import fs from 'node:fs';
import pino from 'pino';
import { PrismaClient } from '@prisma/client';
import { Redis } from 'ioredis';
import { Worker, type ConnectionOptions } from 'bullmq';
import { z } from 'zod';
import { AUTOMATION_QUEUE, type EmailJob } from './contract';
import { renderEmail } from './emails';
import { createMailer } from './mailer';

/**
 * Automation service (P6.4, §7.8): BullMQ consumers for the post-auction emails — winner
 * notification, invoice, seller payout summary and relisting suggestion. It reads the committed
 * facts from PostgreSQL and sends through Mailpit. Deterministic job IDs in the producer mean a
 * retried close/payment job cannot produce a duplicate email (EC-P6-14).
 */

const env = z
  .object({
    DATABASE_URL: z.string().url(),
    REDIS_URL: z.string().url(),
    INSTANCE_ID: z.string().min(1).default('automation'),
    LOG_LEVEL: z.string().default('info'),
    SMTP_HOST: z.string().default('localhost'),
    SMTP_PORT: z.coerce.number().int().positive().default(1025),
    SMTP_FROM: z.string().default('AuctionVerse <auctionverse@auctionverse.test>'),
    PLATFORM_FEE_CENTS: z.coerce.number().int().min(0).default(0),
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

/** BullMQ needs its own connection with `maxRetriesPerRequest: null` (same shape as the backend). */
function bullConnection(redisUrl: string): ConnectionOptions {
  const url = new URL(redisUrl);
  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    username: url.username ? decodeURIComponent(url.username) : undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined,
    db: url.pathname.length > 1 ? Number(url.pathname.slice(1)) : undefined,
    tls: url.protocol === 'rediss:' ? {} : undefined,
    maxRetriesPerRequest: null,
  };
}

async function main(): Promise<void> {
  const prisma = new PrismaClient({ datasourceUrl: config.DATABASE_URL, log: ['error', 'warn'] });
  const redis = new Redis(config.REDIS_URL);
  redis.on('error', (err: Error) => logger.error({ err: err.message }, 'redis error'));

  await prisma.$queryRaw`SELECT 1`;
  await redis.ping();
  startHeartbeat();

  const mailer = createMailer({
    host: config.SMTP_HOST,
    port: config.SMTP_PORT,
    from: config.SMTP_FROM,
  });

  const worker = new Worker<EmailJob>(
    AUTOMATION_QUEUE,
    async (job) => {
      const rendered = await renderEmail(prisma, job.data, {
        platformFeeCents: config.PLATFORM_FEE_CENTS,
      });
      if (!rendered) {
        logger.warn({ jobId: job.id, data: job.data }, 'email skipped: referenced data missing');
        return 'SKIPPED';
      }
      await mailer.send(rendered.to, rendered.content);
      logger.info({ kind: job.data.kind, auctionId: job.data.auctionId, to: rendered.to }, 'email sent');
      return 'SENT';
    },
    { connection: bullConnection(config.REDIS_URL), concurrency: 5 },
  );
  worker.on('failed', (job, err) =>
    logger.error({ jobId: job?.id, kind: job?.data?.kind, err: err.message }, 'email job failed'),
  );
  worker.on('error', (err) => logger.error({ err: err.message }, 'automation worker error'));

  logger.info(
    { smtp: `${config.SMTP_HOST}:${config.SMTP_PORT}`, queue: AUTOMATION_QUEUE },
    'automation started',
  );

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'automation shutting down');
    setTimeout(() => process.exit(1), 10_000).unref();
    await Promise.allSettled([worker.close(), prisma.$disconnect(), redis.quit()]);
    mailer.close();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  logger.fatal({ err }, 'fatal automation startup error');
  process.exit(1);
});
