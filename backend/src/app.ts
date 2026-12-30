import express, { type Express } from 'express';
import helmet from 'helmet';
import pinoHttp from 'pino-http';
import type { PrismaClient } from '@prisma/client';
import type { Redis } from 'ioredis';
import type { Config } from './config';
import type { Logger } from './logger';
import { createAuthMiddleware } from './auth/middleware';
import { createErrorHandler, notFoundHandler } from './http/errors';
import { createOpsRouter } from './http/routes/ops';
import { createAuthRouter } from './http/routes/auth';
import { createAuctionsRouter } from './http/routes/auctions';
import { createAuditRouter } from './http/routes/audit';
import type { AuctionService } from './engine/auctionService';

export interface AppDeps {
  config: Config;
  logger: Logger;
  prisma: PrismaClient;
  redis: Redis;
  auctionService: AuctionService;
}

/** Builds the Express app. No listening here, so tests (Supertest, P7) can use it directly. */
export function createApp(deps: AppDeps): Express {
  const { config, logger, prisma, redis } = deps;
  const app = express();

  // Behind Nginx: trust the first proxy so req.ip is the client's address.
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(helmet());
  app.use(
    pinoHttp({
      logger,
      // Health checks run every few seconds; log them only at debug level.
      autoLogging: { ignore: (req) => req.url === '/api/health' },
    }),
  );
  app.use(express.json({ limit: '100kb' }));

  // Lets curl/the browser see which instance answered, in addition to the `instanceId` body field.
  app.use((_req, res, next) => {
    res.setHeader('X-Instance-Id', config.instanceId);
    next();
  });

  const auth = createAuthMiddleware({ prisma, jwtSecret: config.jwt.secret });

  const api = express.Router();
  api.use(createOpsRouter({ instanceId: config.instanceId, prisma, redis }));
  api.use(createAuthRouter({ prisma, auth, jwt: config.jwt }));
  api.use(
    createAuctionsRouter({
      prisma,
      auth,
      service: deps.auctionService,
      maxExtensions: config.auction.snipeMaxExtensions,
    }),
  );
  // The audit route exists only when the flag is on (EC-P2-18).
  if (config.enableTestEndpoints) api.use(createAuditRouter({ prisma, auth }));
  app.use('/api', api);

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));

  return app;
}
