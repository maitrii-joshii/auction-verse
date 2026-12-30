import type { EngineRejectionReason } from './decision';

export type AckRejectionReason =
  | EngineRejectionReason
  | 'AUCTION_NOT_FOUND'
  | 'FORBIDDEN_ROLE'
  | 'RATE_LIMITED'
  | 'INVALID_PAYLOAD'
  | 'INTERNAL_ERROR';

/** Ack returned for every bid:place / maxbid:set (§6.1). Exactly one per request. */
export interface BidAck {
  status: 'ACCEPTED' | 'REJECTED';
  reason?: AckRejectionReason;
  /** `seq` of the actor's own (last) bid row created by this request. */
  seq?: number;
  version: number;
  instanceId: string;
}

/** Public bid row: bidders appear under an alias only. */
export interface PublicBid {
  seq: number;
  amount: number;
  kind: 'MANUAL' | 'PROXY';
  bidderAlias: string;
  at: string;
}

/**
 * Public auction state sent to clients. Never contains `reservePrice`; only `reserveMet` (EC-P2-19).
 * `minNextBid` is computed by the server from the domain rules.
 */
export interface AuctionView {
  id: number;
  title: string;
  description: string;
  category: string;
  imageUrls: string[];
  sellerAlias: string;
  status: 'DRAFT' | 'SCHEDULED' | 'LIVE' | 'ENDED' | 'CANCELLED';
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
  outcome: 'SOLD' | 'RESERVE_NOT_MET' | 'NO_BIDS' | null;
  winnerAlias: string | null;
  finalPrice: number | null;
  serverNow: number;
}

/**
 * A bidder's own view of an auction they took part in (P4.7): the public view plus whether the item
 * was sold to them and their own highest valid bid. Never exposes another bidder's identity.
 */
export interface BidderAuctionView extends AuctionView {
  /** True when this auction ended SOLD with the requesting bidder as the winner. */
  won: boolean;
  /** The requesting bidder's own highest valid bid on this auction, or null. */
  myHighestBid: number | null;
}

export interface AuctionUpdateEvent {
  auctionId: number;
  status: 'DRAFT' | 'SCHEDULED' | 'LIVE' | 'ENDED' | 'CANCELLED';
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
  outcome: 'SOLD' | 'RESERVE_NOT_MET' | 'NO_BIDS';
  finalPrice: number | null;
  winnerAlias: string | null;
  serverNow: number;
}

/**
 * Payment/fallback state of an ended auction (P6.3), shown in the room so the winner and the seller
 * can see that a failed charge moved the item on (or that it ended unsold).
 */
export interface AuctionPaymentView {
  /** Status of the current (highest-rank) attempt. */
  status: 'PENDING' | 'OFFERED' | 'SUCCEEDED' | 'FAILED' | 'DECLINED' | 'EXPIRED';
  /** Rank of that attempt: 1 = winner, 2 = next-highest bidder, ... */
  rank: number;
  /** True when the fallback exhausted every candidate and the item is unsold. */
  unsold: boolean;
}

export interface AuctionSnapshot {
  auction: AuctionView;
  bids: PublicBid[];
  /** Present once the auction is SOLD and the payment flow has started; null otherwise. */
  payment: AuctionPaymentView | null;
}
