import { Worker, type ConnectionOptions } from 'bullmq';
import type { Logger } from '../logger';
import type { Lifecycle } from '../engine/lifecycle';
import type { AuctioneerService } from '../auctioneer/service';
import type { FraudService } from '../fraud/service';
import type { PaymentService } from '../payments/service';
import {
  QUEUES,
  type AuctionCloseJob,
  type AuctionStartJob,
  type AuctioneerJob,
  type FraudScoreJob,
  type PaymentJob,
} from '../engine/jobs';
import type { JobQueues } from '../engine/queues';
import { dbNow } from '../engine/snapshot';
import type { PrismaClient } from '@prisma/client';

export interface ConsumerDeps {
  connection: ConnectionOptions;
  logger: Logger;
  lifecycle: Lifecycle;
  queues: JobQueues;
  prisma: PrismaClient;
  auctioneer: AuctioneerService;
  fraud: FraudService;
  payments: PaymentService;
}

/**
 * BullMQ consumers (P2.6). Correctness never depends on job delivery: both handlers re-check the
 * database state under the auction row lock, so duplicates and late jobs are harmless.
 */
export function startConsumers(deps: ConsumerDeps): Worker[] {
  const { connection, logger, lifecycle, queues, prisma, auctioneer, fraud, payments } = deps;

  const start = new Worker<AuctionStartJob>(
    QUEUES.auctionStart,
    async (job) => {
      const result = await lifecycle.startAuction(job.data.auctionId);
      if (result.kind === 'early') {
        // Timer fired before the database clock reached starts_at: schedule again.
        await queues.scheduleStart(job.data.auctionId, result.startsAtMs, await dbNow(prisma));
      }
      return result.kind;
    },
    { connection, concurrency: 10 },
  );

  const close = new Worker<AuctionCloseJob>(
    QUEUES.auctionClose,
    async (job) => {
      const { auctionId } = job.data;
      const result = await lifecycle.closeAuction(auctionId);
      if (result.kind === 'early') {
        // An extension moved ends_at (or this job is stale): make sure a job for the current
        // ends_at exists. Same deterministic ID, so BullMQ ignores a duplicate (OP-3, EC-P2-06).
        await queues.scheduleClose(auctionId, result.endsAtMs, await dbNow(prisma));
      }
      return result.kind;
    },
    { connection, concurrency: 20 },
  );

  // AI consumers (P5): the auctioneer rephrases committed facts; fraud scoring is deterministic.
  const auctioneerWorker = new Worker<AuctioneerJob>(
    QUEUES.auctioneer,
    async (job) => (await auctioneer.speak(job.data)).status,
    { connection, concurrency: 10 },
  );
  const fraudWorker = new Worker<FraudScoreJob>(
    QUEUES.fraudScore,
    async (job) => {
      if (job.data.scope === 'bid' && job.data.bidderId !== undefined) {
        await fraud.scoreBid(job.data.auctionId, job.data.bidderId);
      } else if (job.data.scope === 'close') {
        await fraud.scoreClose(job.data.auctionId);
      }
      return 'scored';
    },
    { connection, concurrency: 10 },
  );

  // Payments (P6.3): charge the winner, expire offers, and enqueue relisting suggestions. Every
  // handler is idempotent (deterministic attempt statuses and Stripe idempotency keys, OP-6).
  const paymentWorker = new Worker<PaymentJob>(
    QUEUES.payment,
    async (job) => payments.handleJob(job.data),
    { connection, concurrency: 10 },
  );

  const workers = [start, close, auctioneerWorker, fraudWorker, paymentWorker];
  for (const w of workers) {
    w.on('failed', (job, err) =>
      logger.error({ queue: w.name, jobId: job?.id, err: err.message }, 'job failed'),
    );
    w.on('error', (err) => logger.error({ queue: w.name, err: err.message }, 'worker error'));
  }
  return workers;
}
