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
} as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

export interface AuctionStartJob {
  auctionId: number;
}

export interface AuctionCloseJob {
  auctionId: number;
  /** The `ends_at` (epoch ms) this job was created for. */
  endsAtMs: number;
}

export interface AuctioneerJob {
  auctionId: number;
  version: number;
  type: 'BID' | 'ENDED';
}

export interface FraudScoreJob {
  auctionId: number;
  /** `bid` for a per-bid check, `close` for the whole auction at close. */
  scope: 'bid' | 'close';
  bidderId?: number;
  seq?: number;
}

export const startJobId = (auctionId: number): string => `start_${auctionId}`;
export const closeJobId = (auctionId: number, endsAtMs: number): string =>
  `close_${auctionId}_${endsAtMs}`;
export const auctioneerJobId = (auctionId: number, version: number, type: string): string =>
  `auctioneer_${auctionId}_${version}_${type}`;
export const fraudBidJobId = (auctionId: number, seq: number, bidderId: number): string =>
  `fraud_${auctionId}_${seq}_${bidderId}`;
export const fraudCloseJobId = (auctionId: number): string => `fraudclose_${auctionId}`;

/** Delay until `targetMs`, never negative. */
export function delayUntil(targetMs: number, nowMs: number): number {
  return Math.max(0, targetMs - nowMs);
}
