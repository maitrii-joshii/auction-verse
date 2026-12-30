import { loadConfigOrExit } from './config';
import { createLogger } from './logger';
import { createPrisma } from './db';
import { createRedis } from './redis';
import { startHeartbeat } from './heartbeat';
import { bullConnection, JobQueues } from './engine/queues';
import { Lifecycle } from './engine/lifecycle';
import { createEmitterPublisher } from './worker/emitterPublisher';
import { startConsumers } from './worker/consumers';
import { GroqClient } from './ai/groq';
import { AuctioneerService } from './auctioneer/service';
import { FraudService } from './fraud/service';
import { StripeClient } from './payments/stripe';
import { PaymentService } from './payments/service';

/**
 * Worker process (BullMQ consumers: auction-start, auction-close, auctioneer and fraud-score;
 * payment comes in P6). Closes and starts auctions, broadcasts through the Redis emitter, and
 * reconciles jobs on startup and every RECONCILE_INTERVAL_SEC (OP-2).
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
  const publisher = createEmitterPublisher(redis);
  const lifecycle = new Lifecycle({
    prisma,
    queues,
    logger,
    publisher,
    maxExtensions: config.auction.snipeMaxExtensions,
    goingOnceSec: config.ai.goingOnceSec,
    goingTwiceSec: config.ai.goingTwiceSec,
  });
  const groq = new GroqClient({
    apiKey: config.ai.groqApiKey,
    baseUrl: config.ai.groqBaseUrl,
    timeoutMs: config.ai.timeoutMs,
  });
  const auctioneer = new AuctioneerService({
    prisma,
    groq,
    publisher,
    logger,
    textModel: config.ai.textModel,
    timeoutMs: config.ai.timeoutMs,
  });
  const fraud = new FraudService({ prisma, logger, options: config.fraud });
  const stripe = new StripeClient({
    apiKey: config.payments.stripeSecretKey,
    baseUrl: config.payments.stripeBaseUrl,
  });
  const payments = new PaymentService({
    prisma,
    stripe,
    queues,
    publisher,
    logger,
    payments: {
      enabled: config.payments.enabled,
      offerTtlSec: config.payments.offerTtlSec,
      publishableKey: config.payments.stripePublishableKey,
    },
    comparablesK: config.ai.comparablesK,
  });
  const workers = startConsumers({
    connection,
    logger,
    lifecycle,
    queues,
    prisma,
    auctioneer,
    fraud,
    payments,
  });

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
