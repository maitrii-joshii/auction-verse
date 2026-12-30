import http from 'node:http';
import { loadConfigOrExit } from './config';
import { createLogger } from './logger';
import { createPrisma } from './db';
import { createRedis } from './redis';
import { createApp } from './app';
import { bullConnection, JobQueues } from './engine/queues';
import { BidService } from './engine/bidService';
import { AuctionService } from './engine/auctionService';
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

  const app = createApp({ config, logger, prisma, redis, auctionService });
  const server = http.createServer(app);

  // Socket.IO shares the HTTP server; the bid engine publishes through its Redis-backed rooms.
  // The gateway needs the engine and the engine needs the gateway's publisher, so the publisher
  // is resolved lazily.
  const publisherRef: { current?: ReturnType<typeof createGateway>['publisher'] } = {};
  const bidService = new BidService({
    prisma,
    queues,
    logger,
    instanceId: config.instanceId,
    snipeWindowMs: config.auction.snipeWindowSec * 1000,
    snipeMaxExtensions: config.auction.snipeMaxExtensions,
    publisher: {
      auctionUpdate: (e) => publisherRef.current?.auctionUpdate(e),
      auctionEnded: (e) => publisherRef.current?.auctionEnded(e),
    },
  });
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
