import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Express } from 'express';
import { createApp } from '../../../src/app';
import { loadConfig, type Config } from '../../../src/config';
import { createPrisma, type PrismaClient } from '../../../src/db';
import { createRedis, type Redis } from '../../../src/redis';
import { createLogger } from '../../../src/logger';
import { AuctionService } from '../../../src/engine/auctionService';
import { BidService } from '../../../src/engine/bidService';
import { Lifecycle } from '../../../src/engine/lifecycle';
import { bullConnection, JobQueues } from '../../../src/engine/queues';
import { AdminService } from '../../../src/admin/adminService';
import { PaymentService } from '../../../src/payments/service';
import { TEST_CARD_DECLINED, TEST_CARD_OK } from '../../../scripts/seed/users';
import { FakeStripe, RecordingPublisher } from './fakes';
import { JWT_SECRET, testEnv } from './env';

export interface Harness {
  app: Express;
  config: Config;
  prisma: PrismaClient;
  redis: Redis;
  queues: JobQueues;
  publisher: RecordingPublisher;
  stripe: FakeStripe;
  bidService: BidService;
  /** Same engine with PAYMENTS_ENABLED: bidders without a saved card are rejected. */
  bidServiceWithPayments: BidService;
  lifecycle: Lifecycle;
  payments: PaymentService;
  uploadDir: string;
  tokens: Map<string, string>;
  close(): Promise<void>;
}

const SNIPE_WINDOW_SEC = 30;
export const SNIPE_MAX_EXTENSIONS = 10;

/** Builds the real Express app (and the services behind it) against the test database and Redis. */
export async function createHarness(): Promise<Harness> {
  const { databaseUrl, redisUrl } = testEnv();
  const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'auctionverse-it-'));
  const config = loadConfig({
    NODE_ENV: 'test',
    INSTANCE_ID: 'it',
    LOG_LEVEL: 'silent',
    DATABASE_URL: databaseUrl,
    REDIS_URL: redisUrl,
    JWT_SECRET,
    ENABLE_TEST_ENDPOINTS: 'true',
    PAYMENTS_ENABLED: 'true',
    UPLOAD_DIR: uploadDir,
    // Deliberately no GROQ_API_KEY: the listing draft must use its fallback (EV-P5-22).
  });
  const logger = createLogger({ level: 'silent', instanceId: 'it', service: 'integration' });
  const prisma = createPrisma(databaseUrl);
  const redis = createRedis(redisUrl, logger);
  const queues = new JobQueues(bullConnection(redisUrl), logger);
  const publisher = new RecordingPublisher();
  const stripe = new FakeStripe();

  const auctionService = new AuctionService(prisma, queues, config.auction.defaultDurationSec);
  const adminService = new AdminService({
    prisma,
    queues,
    publisher,
    logger,
    maxExtensions: SNIPE_MAX_EXTENSIONS,
  });
  const payments = new PaymentService({
    prisma,
    stripe,
    queues,
    publisher,
    logger,
    payments: { enabled: true, offerTtlSec: 300, publishableKey: 'pk_test_fake' },
    comparablesK: config.ai.comparablesK,
  });
  const bidDeps = {
    prisma,
    queues,
    logger,
    instanceId: 'it',
    snipeWindowMs: SNIPE_WINDOW_SEC * 1000,
    snipeMaxExtensions: SNIPE_MAX_EXTENSIONS,
    goingOnceSec: config.ai.goingOnceSec,
    goingTwiceSec: config.ai.goingTwiceSec,
    publisher,
  };
  const bidService = new BidService({ ...bidDeps, paymentsEnabled: false });
  const bidServiceWithPayments = new BidService({ ...bidDeps, paymentsEnabled: true });
  const lifecycle = new Lifecycle({
    prisma,
    queues,
    logger,
    publisher,
    maxExtensions: SNIPE_MAX_EXTENSIONS,
    goingOnceSec: config.ai.goingOnceSec,
    goingTwiceSec: config.ai.goingTwiceSec,
  });
  const app = createApp({
    config,
    logger,
    prisma,
    redis,
    auctionService,
    adminService,
    paymentService: payments,
  });

  await resetState({ prisma, redis });

  return {
    app,
    config,
    prisma,
    redis,
    queues,
    publisher,
    stripe,
    bidService,
    bidServiceWithPayments,
    lifecycle,
    payments,
    uploadDir,
    tokens: new Map(),
    async close() {
      await Promise.allSettled([queues.closeAll(), prisma.$disconnect(), redis.quit()]);
      fs.rmSync(uploadDir, { recursive: true, force: true });
    },
  };
}

/**
 * Resets everything the tests change (P7.1): auctions and everything hanging off them, Redis (queues),
 * and the users' status and cards. The seeded users, bots and sold items stay.
 */
export async function resetState(deps: {
  prisma: PrismaClient;
  redis: Redis;
  publisher?: RecordingPublisher;
  stripe?: FakeStripe;
}): Promise<void> {
  const { prisma, redis } = deps;
  deps.publisher?.reset();
  deps.stripe?.reset();
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE payment_attempts, fraud_alerts, announcements, bid_receipts, max_bids, bids, auctions RESTART IDENTITY CASCADE',
  );
  await prisma.$executeRawUnsafe(
    `UPDATE users SET status = 'ACTIVE', stripe_customer_id = NULL, card_fingerprint = NULL,
       payment_method_id = CASE
         WHEN email = 'bidder4@auctionverse.test' THEN '${TEST_CARD_DECLINED}'
         WHEN role = 'BIDDER' THEN '${TEST_CARD_OK}'
         ELSE NULL END`,
  );
  await redis.flushdb();
}
