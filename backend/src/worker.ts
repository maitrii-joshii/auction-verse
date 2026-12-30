import { loadConfigOrExit } from './config';
import { createLogger } from './logger';
import { createPrisma } from './db';
import { createRedis } from './redis';
import { startHeartbeat } from './heartbeat';

/**
 * Worker process (BullMQ consumers: auction-start, auction-close, auctioneer, fraud-score, payment).
 * P0 provides the process skeleton with working connections and graceful shutdown; the queues and
 * consumers are added in P2 and later phases.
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
  logger.info('worker started (no consumers registered yet; added in P2)');

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'worker shutting down');
    setTimeout(() => process.exit(1), 10_000).unref();
    await Promise.allSettled([prisma.$disconnect(), redis.quit()]);
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('fatal worker startup error', err);
  process.exit(1);
});
