/**
 * Queue names and deterministic job IDs (§7.2). BullMQ rejects custom IDs that contain ":" or are
 * plain integers, so the logical IDs `close:{auctionId}:{endsAt}` use "_" as the separator here.
 * Adding a job with an ID that already exists is a no-op, which makes enqueueing idempotent.
 */

export const QUEUES = {
  auctionStart: 'auction-start',
  auctionClose: 'auction-close',
  auctioneer: 'auctioneer',
  fraudScore: 'fraud-score',
  payment: 'payment',
} as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

/**
 * Automation (post-auction email) queue. It is consumed by the separate `automation` service, so the
 * name and the job payload shape must stay in sync with `automation/src/contract.ts` (§3.2, §7.8).
 */
export const AUTOMATION_QUEUE = 'automation-email';

export type EmailKind = 'WINNER' | 'INVOICE' | 'PAYOUT' | 'RELIST' | 'OFFER';

/** A relisting suggestion computed by the worker and rendered by the automation service (P6.4). */
export interface RelistSuggestion {
  /** New suggested start price in cents, or null when there is no data. */
  startPrice: number | null;
  /** Reserve hint in cents, or null. */
  reserveHint: number | null;
  /** Highest bid received on the auction, in cents, or null when there were no bids. */
  highestBid: number | null;
}

export interface EmailJob {
  kind: EmailKind;
  auctionId: number;
  /** Set for WINNER / INVOICE / PAYOUT: the successful attempt the email is about. */
  attemptId?: number;
  /** Set for RELIST: the deterministic suggestion shown in the email. */
  suggestion?: RelistSuggestion;
}

export interface AuctionStartJob {
  auctionId: number;
}

export interface AuctionCloseJob {
  auctionId: number;
  /** The `ends_at` (epoch ms) this job was created for. */
  endsAtMs: number;
}

export type AuctioneerType = 'BID' | 'ENDED' | 'CORRECTION' | 'GOING_ONCE' | 'GOING_TWICE';

export interface AuctioneerJob {
  auctionId: number;
  version: number;
  type: AuctioneerType;
  /** Committed price the event is about; lets the worker detect a stale announcement. */
  price?: number;
  /** For the time-based ticks: the `ends_at` (epoch ms) this tick was scheduled for. */
  endsAtMs?: number;
}

export interface FraudScoreJob {
  auctionId: number;
  /** `bid` for a per-bid check, `close` for the whole auction at close. */
  scope: 'bid' | 'close';
  bidderId?: number;
  seq?: number;
}

/**
 * Payment worker job (P6.3, §7.8):
 *  - `start`   charge the winner and run the fallback flow when the charge fails;
 *  - `expire`  an OFFERED attempt reached its TTL: expire it and move to the next candidate;
 *  - `relist`  no successful payment / no bids: compute the suggestion and enqueue the relist email.
 */
export interface PaymentJob {
  auctionId: number;
  action: 'start' | 'expire' | 'relist';
  /** Set for `expire`. */
  attemptId?: number;
}

export const startJobId = (auctionId: number): string => `start_${auctionId}`;
export const closeJobId = (auctionId: number, endsAtMs: number): string =>
  `close_${auctionId}_${endsAtMs}`;
export const auctioneerJobId = (auctionId: number, version: number, type: string): string =>
  `auctioneer_${auctionId}_${version}_${type}`;
export const auctioneerTickJobId = (auctionId: number, type: string, endsAtMs: number): string =>
  `auctioneertick_${auctionId}_${type}_${endsAtMs}`;

export const fraudBidJobId = (auctionId: number, seq: number, bidderId: number): string =>
  `fraud_${auctionId}_${seq}_${bidderId}`;
export const fraudCloseJobId = (auctionId: number): string => `fraudclose_${auctionId}`;

// Payment jobs. Deterministic IDs so a retried close job never starts two payment flows (EC-P2-05).
export const paymentStartJobId = (auctionId: number): string => `payment_${auctionId}_start`;
export const paymentRelistJobId = (auctionId: number): string => `payment_${auctionId}_relist`;
export const paymentExpireJobId = (auctionId: number, attemptId: number): string =>
  `payment_${auctionId}_expire_${attemptId}`;

// Automation emails. One job per (kind, auction): a close-job retry can't send a duplicate (EC-P6-14).
export const emailJobId = (kind: string, auctionId: number): string =>
  `email_${kind}_${auctionId}`;

/** Delay until `targetMs`, never negative. */
export function delayUntil(targetMs: number, nowMs: number): number {
  return Math.max(0, targetMs - nowMs);
}
