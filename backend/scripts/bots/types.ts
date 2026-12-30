/**
 * Shared types for the P3 verification tools (bot engine + self-verifying load test).
 * See docs/eval/phase-3-eval.md and systemArchitecture.md §7.4.
 */

/** The ack the engine returns for one bid:place / maxbid:set (§6.1). */
export interface BidAck {
  status: 'ACCEPTED' | 'REJECTED';
  reason?: string;
  /** `seq` of the actor's own last bid row created by this request (absent when nothing was added). */
  seq?: number;
  version: number;
  instanceId: string;
}

export interface AuditBid {
  id: number;
  auctionId: number;
  bidderId: number;
  amount: number;
  kind: 'MANUAL' | 'PROXY';
  seq: number;
  clientBidId: string | null;
  status: 'VALID' | 'CANCELLED';
  createdAt: string;
}

export interface AuditMaxBid {
  auctionId: number;
  bidderId: number;
  maxAmount: number;
  setAt: string;
  active: boolean;
}

export interface AuditReceipt {
  bidderId: number;
  clientBidId: string;
  /** The request as decided under the lock: { kind: 'MANUAL' | 'MAX', amount, atMs }. */
  request: { kind: 'MANUAL' | 'MAX'; amount: number; atMs: number };
  ack: BidAck;
}

export interface AuditAuction {
  id: number;
  startingPrice: number;
  reservePrice: number | null;
  currentPrice: number;
  leaderId: number | null;
  bidSeq: number;
  version: number;
  extensionCount: number;
  status: string;
  outcome: 'SOLD' | 'RESERVE_NOT_MET' | 'NO_BIDS' | null;
  winnerId: number | null;
  finalPrice: number | null;
}

/** Body of GET /api/auctions/:id/audit (§6.1, P2.8). */
export interface AuditData {
  auction: AuditAuction;
  bids: AuditBid[];
  maxBids: AuditMaxBid[];
  receipts: AuditReceipt[];
}

/** One request a bot sent, with the ack it received (P3.1: "records every send and ack"). */
export interface BotSend {
  bidderId: number;
  clientBidId: string;
  event: 'bid:place' | 'maxbid:set';
  amount: number;
  ack: BidAck;
  latencyMs: number;
}

export interface VerifyInput {
  audit: AuditData;
  /** Every request the bots sent that got an ack. */
  sends: BotSend[];
  /** Requests that never got an ack (socket/ack timeout) — must be 0 (EC-P3-01). */
  lost: number;
  maxExtensions: number;
}

export interface Check {
  id: string;
  title: string;
  ok: boolean;
  detail: string;
}

export interface VerifyResult {
  ok: boolean;
  checks: Check[];
}

export type TimingProfile = 'uniform' | 'backloaded' | 'last-second';

/** One bot's plan: a valuation plus when/what it bids. */
export interface BotPlan {
  /** 1-based index into the seeded bot list. */
  bidderIndex: number;
  valuation: number;
  primary: { atMs: number; kind: 'MANUAL' | 'MAX'; amount: number };
  snipe: { atMs: number; kind: 'MANUAL'; amount: number } | null;
}

export interface BotRunOptions {
  auctionId: number;
  /** Absolute epoch ms when the bots start bidding. */
  startMs: number;
  /** Absolute epoch ms when the auction ends (initial, before any extension). */
  endsAtMs: number;
  count: number;
  minAmount: number;
  maxAmount: number;
  timing: TimingProfile;
  /** Share of bots (0..100) that also place a last-second manual bid. */
  snipePct: number;
  /** How long before `endsAtMs` a snipe fires. */
  snipeLeadMs: number;
  /** Share of bots (0..100) whose primary action is a manual bid instead of a max bid. */
  manualPct: number;
  seed: number | string;
}

export interface Session {
  token: string;
  user: { id: number; email: string; displayName: string; role: string };
}
