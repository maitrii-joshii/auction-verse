import { Queue, type ConnectionOptions, type JobsOptions } from 'bullmq';
import type { Logger } from '../logger';
import {
  AUTOMATION_QUEUE,
  QUEUES,
  auctioneerJobId,
  auctioneerTickJobId,
  closeJobId,
  delayUntil,
  emailJobId,
  fraudBidJobId,
  fraudCloseJobId,
  paymentExpireJobId,
  paymentRelistJobId,
  paymentStartJobId,
  startJobId,
  type AuctionCloseJob,
  type AuctionStartJob,
  type AuctioneerJob,
  type AuctioneerType,
  type EmailJob,
  type FraudScoreJob,
  type PaymentJob,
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
  readonly payment: Queue<PaymentJob>;
  /** Consumed by the separate `automation` service (post-auction emails). */
  readonly automation: Queue<EmailJob>;

  constructor(
    connection: ConnectionOptions,
    private readonly logger: Logger,
  ) {
    this.start = new Queue(QUEUES.auctionStart, { connection, defaultJobOptions: DEFAULT_OPTS });
    this.close = new Queue(QUEUES.auctionClose, { connection, defaultJobOptions: DEFAULT_OPTS });
    this.auctioneer = new Queue(QUEUES.auctioneer, { connection, defaultJobOptions: DEFAULT_OPTS });
    this.fraud = new Queue(QUEUES.fraudScore, { connection, defaultJobOptions: DEFAULT_OPTS });
    this.payment = new Queue(QUEUES.payment, { connection, defaultJobOptions: DEFAULT_OPTS });
    this.automation = new Queue(AUTOMATION_QUEUE, { connection, defaultJobOptions: DEFAULT_OPTS });
    for (const q of [
      this.start,
      this.close,
      this.auctioneer,
      this.fraud,
      this.payment,
      this.automation,
    ]) {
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

  /** Event-driven auctioneer job (bid, close, admin correction). */
  async enqueueAuctioneer(job: AuctioneerJob): Promise<void> {
    await this.safe('enqueueAuctioneer', () =>
      this.auctioneer.add('say', job, {
        jobId: auctioneerJobId(job.auctionId, job.version, job.type),
      }),
    );
  }

  /**
   * Schedules a "going once/twice" tick at `offsetSec` before `ends_at` (§7.6). Ticks that would be
   * in the past are skipped; a new `ends_at` (extension) schedules new ones with a different ID.
   */
  async scheduleAuctioneerTick(
    auctionId: number,
    type: Extract<AuctioneerType, 'GOING_ONCE' | 'GOING_TWICE'>,
    version: number,
    endsAtMs: number,
    offsetSec: number,
    nowMs: number,
  ): Promise<void> {
    const fireAt = endsAtMs - offsetSec * 1000;
    if (fireAt <= nowMs) return;
    await this.safe('scheduleAuctioneerTick', () =>
      this.auctioneer.add(
        'say',
        { auctionId, version, type, endsAtMs },
        {
          jobId: auctioneerTickJobId(auctionId, type, endsAtMs),
          delay: delayUntil(fireAt, nowMs),
        },
      ),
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

  /** Payment worker: charge the winner / run the fallback flow (§7.8). */
  async enqueuePaymentStart(auctionId: number): Promise<void> {
    await this.safe('enqueuePaymentStart', () =>
      this.payment.add('payment', { auctionId, action: 'start' }, { jobId: paymentStartJobId(auctionId) }),
    );
  }

  /** No sale / no successful payment: compute the relisting suggestion and email the seller. */
  async enqueueRelist(auctionId: number): Promise<void> {
    await this.safe('enqueueRelist', () =>
      this.payment.add('payment', { auctionId, action: 'relist' }, { jobId: paymentRelistJobId(auctionId) }),
    );
  }

  /** Expire an OFFERED attempt after OFFER_TTL_SEC, then move to the next candidate. */
  async scheduleOfferExpiry(auctionId: number, attemptId: number, expiresAtMs: number, nowMs: number): Promise<void> {
    await this.safe('scheduleOfferExpiry', () =>
      this.payment.add(
        'payment',
        { auctionId, action: 'expire', attemptId },
        { jobId: paymentExpireJobId(auctionId, attemptId), delay: delayUntil(expiresAtMs, nowMs) },
      ),
    );
  }

  /**
   * Enqueue one automation email. Deterministic ID per (kind, auction): a retried close or payment job
   * cannot produce a duplicate email (EC-P6-14). Extra attempts and a longer backoff let the email
   * wait out a temporary Mailpit outage and still be delivered (EC-P6-13).
   */
  async enqueueEmail(job: EmailJob): Promise<void> {
    await this.safe('enqueueEmail', () =>
      this.automation.add('email', job, {
        jobId: emailJobId(job.kind, job.auctionId),
        attempts: 20,
        backoff: { type: 'exponential', delay: 2_000 },
      }),
    );
  }

  async closeAll(): Promise<void> {
    await Promise.allSettled([
      this.start.close(),
      this.close.close(),
      this.auctioneer.close(),
      this.fraud.close(),
      this.payment.close(),
      this.automation.close(),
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
