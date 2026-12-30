import { Worker, type ConnectionOptions } from 'bullmq';
import type { Logger } from '../logger';
import type { Lifecycle } from '../engine/lifecycle';
import {
  QUEUES,
  type AuctionCloseJob,
  type AuctionStartJob,
  type AuctioneerJob,
  type FraudScoreJob,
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
}

/**
 * BullMQ consumers (P2.6). Correctness never depends on job delivery: both handlers re-check the
 * database state under the auction row lock, so duplicates and late jobs are harmless.
 */
export function startConsumers(deps: ConsumerDeps): Worker[] {
  const { connection, logger, lifecycle, queues, prisma } = deps;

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

  // Placeholder consumers: the AI consumers are built in P5 (P2.4). Acknowledge and drop.
  const auctioneer = new Worker<AuctioneerJob>(QUEUES.auctioneer, async () => 'noop', {
    connection,
    concurrency: 10,
  });
  const fraud = new Worker<FraudScoreJob>(QUEUES.fraudScore, async () => 'noop', {
    connection,
    concurrency: 10,
  });

  const workers = [start, close, auctioneer, fraud];
  for (const w of workers) {
    w.on('failed', (job, err) =>
      logger.error({ queue: w.name, jobId: job?.id, err: err.message }, 'job failed'),
    );
    w.on('error', (err) => logger.error({ queue: w.name, err: err.message }, 'worker error'));
  }
  return workers;
}
