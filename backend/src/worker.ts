import { loadConfigOrExit } from './config';
import { createLogger } from './logger';
import { createPrisma } from './db';
import { createRedis } from './redis';
import { startHeartbeat } from './heartbeat';
import { bullConnection, JobQueues } from './engine/queues';
import { Lifecycle } from './engine/lifecycle';
import { createEmitterPublisher } from './worker/emitterPublisher';
import { startConsumers } from './worker/consumers';

/**
 * Worker process (BullMQ consumers: auction-start, auction-close, plus the auctioneer and
 * fraud-score placeholders; payment comes in P6). Closes and starts auctions, broadcasts through
 * the Redis emitter, and reconciles jobs on startup and every RECONCILE_INTERVAL_SEC (OP-2).
 */
async function main(): Promise<void> {
  const config = loadConfigOrExit();
  const logger = createLogger({
    level: config.logLevel,
    instanceId: config.instanceId,
    service: 'worker',
  });

  const prisma = createPrisma(config.databaseUrl);
  const redis = createRedis(config.redisUrl, logger);

  await prisma.$queryRaw`SELECT 1`;
  await redis.ping();
  startHeartbeat();

  const connection = bullConnection(config.redisUrl);
  const queues = new JobQueues(connection, logger);
  const lifecycle = new Lifecycle({
    prisma,
    queues,
    logger,
    publisher: createEmitterPublisher(redis),
    maxExtensions: config.auction.snipeMaxExtensions,
  });
  const workers = startConsumers({ connection, logger, lifecycle, queues, prisma });

  const reconcile = async () => {
    try {
      const r = await lifecycle.reconcile();
      logger.info(r, 'reconciled jobs');
    } catch (err) {
      logger.error({ err: (err as Error).message }, 'reconciliation failed');
    }
  };
  await reconcile();
  setInterval(() => void reconcile(), config.auction.reconcileIntervalSec * 1000).unref();
  logger.info('worker started');

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'worker shutting down');
    setTimeout(() => process.exit(1), 10_000).unref();
    await Promise.allSettled(workers.map((w) => w.close()));
    await Promise.allSettled([queues.closeAll(), prisma.$disconnect(), redis.quit()]);
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('fatal worker startup error', err);
  process.exit(1);
});
