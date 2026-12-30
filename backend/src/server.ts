import http from 'node:http';
import { loadConfigOrExit } from './config';
import { createLogger } from './logger';
import { createPrisma } from './db';
import { createRedis } from './redis';
import { createApp } from './app';
import { bullConnection, JobQueues } from './engine/queues';
import { BidService } from './engine/bidService';
import { AuctionService } from './engine/auctionService';
import { AdminService } from './admin/adminService';
import { StripeClient } from './payments/stripe';
import { PaymentService } from './payments/service';
import type { Publisher } from './engine/publisher';
import { createGateway } from './realtime/gateway';

async function main(): Promise<void> {
  const config = loadConfigOrExit();
  const logger = createLogger({
    level: config.logLevel,
    instanceId: config.instanceId,
    service: 'api',
  });

  const prisma = createPrisma(config.databaseUrl);
  const redis = createRedis(config.redisUrl, logger);

  const queues = new JobQueues(bullConnection(config.redisUrl), logger);
  const auctionService = new AuctionService(prisma, queues, config.auction.defaultDurationSec);

  // The gateway is created after the services, but the services publish through these lazy
  // delegates so both directions can share one publisher.
  const publisherRef: { current?: ReturnType<typeof createGateway>['publisher'] } = {};
  const publisher: Publisher = {
    auctionUpdate: (e) => publisherRef.current?.auctionUpdate(e),
    auctionEnded: (e) => publisherRef.current?.auctionEnded(e),
    auctioneerSay: (e) => publisherRef.current?.auctioneerSay(e),
    bidCancelled: (e) => publisherRef.current?.bidCancelled(e),
    disconnectUser: (userId) => publisherRef.current?.disconnectUser(userId),
  };
  const bidService = new BidService({
    prisma,
    queues,
    logger,
    instanceId: config.instanceId,
    snipeWindowMs: config.auction.snipeWindowSec * 1000,
    snipeMaxExtensions: config.auction.snipeMaxExtensions,
    goingOnceSec: config.ai.goingOnceSec,
    goingTwiceSec: config.ai.goingTwiceSec,
    paymentsEnabled: config.payments.enabled,
    publisher,
  });
  const adminService = new AdminService({
    prisma,
    queues,
    publisher,
    logger,
    maxExtensions: config.auction.snipeMaxExtensions,
  });
  const stripe = new StripeClient({
    apiKey: config.payments.stripeSecretKey,
    baseUrl: config.payments.stripeBaseUrl,
  });
  const paymentService = new PaymentService({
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

  const app = createApp({
    config,
    logger,
    prisma,
    redis,
    auctionService,
    adminService,
    paymentService,
  });
  const server = http.createServer(app);
  const gateway = createGateway({ httpServer: server, config, logger, prisma, redis, bidService });
  publisherRef.current = gateway.publisher;

  server.listen(config.port, () => {
    logger.info({ port: config.port }, 'api listening');
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'shutting down');
    // Hard stop if connections do not drain in time.
    setTimeout(() => process.exit(1), 10_000).unref();
    await gateway.io.close().catch(() => undefined);
    server.closeAllConnections();
    await Promise.allSettled([queues.closeAll(), prisma.$disconnect(), redis.quit()]);
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('fatal startup error', err);
  process.exit(1);
});
