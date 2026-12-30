import { Queue, type ConnectionOptions, type JobsOptions } from 'bullmq';
import type { Logger } from '../logger';
import {
  QUEUES,
  auctioneerJobId,
  closeJobId,
  delayUntil,
  fraudBidJobId,
  fraudCloseJobId,
  startJobId,
  type AuctionCloseJob,
  type AuctionStartJob,
  type AuctioneerJob,
  type FraudScoreJob,
} from './jobs';

/** BullMQ connection options from a redis:// URL (workers need `maxRetriesPerRequest: null`). */
export function bullConnection(redisUrl: string): ConnectionOptions {
  const url = new URL(redisUrl);
  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    username: url.username ? decodeURIComponent(url.username) : undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined,
    db: url.pathname.length > 1 ? Number(url.pathname.slice(1)) : undefined,
    tls: url.protocol === 'rediss:' ? {} : undefined,
    maxRetriesPerRequest: null,
  };
}

const DEFAULT_OPTS: JobsOptions = {
  removeOnComplete: { age: 3600, count: 1000 },
  removeOnFail: { age: 24 * 3600 },
  attempts: 5,
  backoff: { type: 'exponential', delay: 500 },
};

/**
 * Enqueue helpers shared by the API (post-commit side effects) and the worker. Every job has a
 * deterministic ID, so re-enqueueing is a no-op in BullMQ. Failures are logged and swallowed: the
 * committed database state is authoritative, and reconciliation / self-rescheduling close jobs
 * recover missed jobs (EC-P2-14, EC-P2-15).
 */
export class JobQueues {
  readonly start: Queue<AuctionStartJob>;
  readonly close: Queue<AuctionCloseJob>;
  readonly auctioneer: Queue<AuctioneerJob>;
  readonly fraud: Queue<FraudScoreJob>;

  constructor(
    connection: ConnectionOptions,
    private readonly logger: Logger,
  ) {
    this.start = new Queue(QUEUES.auctionStart, { connection, defaultJobOptions: DEFAULT_OPTS });
    this.close = new Queue(QUEUES.auctionClose, { connection, defaultJobOptions: DEFAULT_OPTS });
    this.auctioneer = new Queue(QUEUES.auctioneer, { connection, defaultJobOptions: DEFAULT_OPTS });
    this.fraud = new Queue(QUEUES.fraudScore, { connection, defaultJobOptions: DEFAULT_OPTS });
    for (const q of [this.start, this.close, this.auctioneer, this.fraud]) {
      q.on('error', (err) => logger.error({ err: err.message, queue: q.name }, 'queue error'));
    }
  }

  async scheduleStart(auctionId: number, startsAtMs: number, nowMs: number): Promise<void> {
    await this.safe('scheduleStart', () =>
      this.start.add(
        'start',
        { auctionId },
        {
          jobId: startJobId(auctionId),
          delay: delayUntil(startsAtMs, nowMs),
        },
      ),
    );
  }

  async scheduleClose(auctionId: number, endsAtMs: number, nowMs: number): Promise<void> {
    await this.safe('scheduleClose', () =>
      this.close.add(
        'close',
        { auctionId, endsAtMs },
        {
          jobId: closeJobId(auctionId, endsAtMs),
          delay: delayUntil(endsAtMs, nowMs),
        },
      ),
    );
  }

  /** Placeholder consumers until P5; the jobs are enqueued so the hooks are in place (P2.4). */
  async enqueueAuctioneer(job: AuctioneerJob): Promise<void> {
    await this.safe('enqueueAuctioneer', () =>
      this.auctioneer.add('say', job, {
        jobId: auctioneerJobId(job.auctionId, job.version, job.type),
      }),
    );
  }

  async enqueueFraudBid(auctionId: number, bidderId: number, seq: number): Promise<void> {
    await this.safe('enqueueFraudBid', () =>
      this.fraud.add(
        'score',
        { auctionId, scope: 'bid', bidderId, seq },
        {
          jobId: fraudBidJobId(auctionId, seq, bidderId),
        },
      ),
    );
  }

  async enqueueFraudClose(auctionId: number): Promise<void> {
    await this.safe('enqueueFraudClose', () =>
      this.fraud.add('score', { auctionId, scope: 'close' }, { jobId: fraudCloseJobId(auctionId) }),
    );
  }

  async closeAll(): Promise<void> {
    await Promise.allSettled([
      this.start.close(),
      this.close.close(),
      this.auctioneer.close(),
      this.fraud.close(),
    ]);
  }

  private async safe(what: string, fn: () => Promise<unknown>): Promise<void> {
    try {
      await fn();
    } catch (err) {
      this.logger.error({ err: (err as Error).message, what }, 'failed to enqueue job');
    }
  }
}
