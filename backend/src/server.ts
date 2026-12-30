import http from 'node:http';
import { loadConfigOrExit } from './config';
import { createLogger } from './logger';
import { createPrisma } from './db';
import { createRedis } from './redis';
import { createApp } from './app';

async function main(): Promise<void> {
  const config = loadConfigOrExit();
  const logger = createLogger({
    level: config.logLevel,
    instanceId: config.instanceId,
    service: 'api',
  });

  const prisma = createPrisma(config.databaseUrl);
  const redis = createRedis(config.redisUrl, logger);

  const app = createApp({ config, logger, prisma, redis });
  // Socket.IO attaches to this same HTTP server in P2.
  const server = http.createServer(app);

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
    server.close();
    server.closeAllConnections();
    await Promise.allSettled([prisma.$disconnect(), redis.quit()]);
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('fatal startup error', err);
  process.exit(1);
});
