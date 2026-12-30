/**
 * Client-side types mirroring the backend DTOs (backend/src/engine/types.ts and the REST payloads).
 * The frontend never computes prices, winners or deadlines: every value below the client needs is
 * produced by the server and rendered as-is (P4, §8).
 */

export type Role = 'SELLER' | 'BIDDER' | 'ADMIN';
export type UserStatus = 'ACTIVE' | 'SUSPENDED';
export type AuctionStatus = 'DRAFT' | 'SCHEDULED' | 'LIVE' | 'ENDED' | 'CANCELLED';
export type Outcome = 'SOLD' | 'RESERVE_NOT_MET' | 'NO_BIDS';
export type BidKind = 'MANUAL' | 'PROXY';

export interface User {
  id: number;
  email: string;
  displayName: string;
  role: Role;
  status?: UserStatus;
}

export interface LoginResponse {
  token: string;
  expiresInSec: number;
  user: User;
}

/** Public bid row: bidders appear under an alias only (backend PublicBid). */
export interface PublicBid {
  seq: number;
  amount: number;
  kind: BidKind;
  bidderAlias: string;
  at: string;
}

/** Public auction state (backend AuctionView). Never contains the reserve amount. */
export interface AuctionView {
  id: number;
  title: string;
  description: string;
  category: string;
  imageUrls: string[];
  sellerAlias: string;
  status: AuctionStatus;
  startingPrice: number;
  currentPrice: number;
  minNextBid: number;
  leaderAlias: string | null;
  startsAt: string | null;
  endsAt: string | null;
  extensionCount: number;
  maxExtensions: number;
  version: number;
  reserveMet: boolean | null;
  bidCount: number;
  outcome: Outcome | null;
  winnerAlias: string | null;
  finalPrice: number | null;
  serverNow: number;
}

/** The seller's own listing adds their private reserve and duration. */
export interface SellerAuctionView extends AuctionView {
  reservePrice: number | null;
  durationSec: number;
}

export interface AuctionSnapshot {
  auction: AuctionView;
  bids: PublicBid[];
}

export interface AuctionUpdateEvent {
  auctionId: number;
  status: AuctionStatus;
  version: number;
  price: number;
  minNextBid: number;
  leaderAlias: string | null;
  endsAt: string | null;
  serverNow: number;
  extensionCount: number;
  reserveMet: boolean | null;
  newBids: PublicBid[];
}

export interface AuctionEndedEvent {
  auctionId: number;
  version: number;
  outcome: Outcome;
  finalPrice: number | null;
  winnerAlias: string | null;
  serverNow: number;
}

/** Every bid / max-bid request gets exactly one ack (§6.1). */
export interface BidAck {
  status: 'ACCEPTED' | 'REJECTED';
  reason?: string;
  seq?: number;
  version: number;
  instanceId: string;
}

/** `auctioneer:say` is emitted by the AI auctioneer (P5); the room renders it when present. */
export interface AuctioneerSay {
  auctionId?: number;
  text: string;
  eventVersion?: number;
  source?: 'LLM' | 'TEMPLATE';
}

/** One sold-item comparable returned by the listing assistant (P5.3). */
export interface ListingComparable {
  id: number;
  title: string;
  category: string;
  soldPrice: number;
  similarity: number;
}

export interface ListingDraft {
  title: string;
  description: string;
  category: string;
  keywords: string[];
}

/** Response of POST /listings/draft. */
export interface ListingDraftResponse {
  draft: ListingDraft;
  imageUrls: string[];
  suggestions: {
    source: 'AI' | 'FALLBACK';
    startingPrice: number | null;
    comparables: ListingComparable[];
  };
}

export interface AdminFraudSignal {
  rule: string;
  value: number;
  threshold: number;
  weight: number;
  detail: string;
}

export interface AdminFraudAlert {
  id: number;
  userId: number;
  userName: string;
  userStatus: UserStatus;
  auctionId: number | null;
  auctionTitle: string | null;
  auctionStatus: AuctionStatus | null;
  score: number;
  signals: AdminFraudSignal[];
  explanation: string;
  status: string;
  createdAt: string;
  leadingBidId: number | null;
}

/** One live next-highest-bidder offer (P6.3, P6.5). */
export interface WalletOffer {
  id: number;
  auctionId: number;
  auctionTitle: string;
  amount: number;
  rank: number;
  offerExpiresAt: string | null;
  createdAt: string;
}

/** Response of GET /wallet. */
export interface WalletView {
  paymentsEnabled: boolean;
  hasCard: boolean;
  cardFingerprint: string | null;
  offers: WalletOffer[];
}

/** Response of POST /payments/setup-intent. */
export interface SetupIntentResult {
  available: boolean;
  reason?: 'PAYMENTS_DISABLED' | 'STRIPE_NOT_CONFIGURED' | 'STRIPE_ERROR';
  setupIntentId?: string;
  clientSecret?: string | null;
  publishableKey?: string;
}
