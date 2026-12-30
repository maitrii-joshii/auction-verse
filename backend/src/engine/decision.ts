import {
  extendAuction,
  resolveBid,
  type AuctionState,
  type Bid,
  type BidAction,
  type MaxBid,
} from '../domain';

/**
 * Pure part of the bid engine (§7.1): given the locked auction row, its valid bids / active max bids,
 * the bidder and the database clock, decide whether the action is accepted and what changes.
 * No I/O here, so every rule is unit-tested without a database.
 */

export type EngineRejectionReason =
  | 'AUCTION_NOT_LIVE'
  | 'AUCTION_ENDED'
  | 'USER_SUSPENDED'
  | 'OWN_AUCTION'
  | 'INVALID_AMOUNT'
  | 'INVALID_TIMESTAMP'
  | 'BELOW_MINIMUM'
  | 'ALREADY_LEADING'
  | 'MAX_BID_NOT_RAISED'
  | 'CARD_REQUIRED';

export interface LockedAuction {
  status: 'DRAFT' | 'SCHEDULED' | 'LIVE' | 'ENDED' | 'CANCELLED';
  sellerId: number;
  startingPrice: number;
  currentPrice: number;
  leaderId: number | null;
  /** Epoch ms. */
  endsAt: number | null;
  extensionCount: number;
  bidSeq: number;
}

export interface DecisionInput {
  auction: LockedAuction;
  /** Valid bids in `seq` order. */
  bids: Bid[];
  /** Active max bids. */
  maxBids: MaxBid[];
  bidder: { id: number; status: 'ACTIVE' | 'SUSPENDED'; hasPaymentMethod?: boolean };
  action: Pick<BidAction, 'type' | 'amount'>;
  /** Database clock, epoch ms. */
  now: number;
  snipeWindowMs: number;
  snipeMaxExtensions: number;
  /** When true (PAYMENTS_ENABLED), a bidder without a saved card is rejected (P6.2, EC-P6-01). */
  paymentsEnabled?: boolean;
}

export interface NewBidRow {
  bidderId: number;
  amount: number;
  kind: 'MANUAL' | 'PROXY';
  seq: number;
}

export type Decision =
  | { accepted: false; reason: EngineRejectionReason }
  | {
      accepted: true;
      newBids: NewBidRow[];
      currentPrice: number;
      leaderId: number | null;
      endsAt: number;
      extensionCount: number;
      extended: boolean;
      /** The actor's max bid after the action (only for MAX actions). */
      maxBid: { bidderId: number; amount: number; setAt: number } | null;
    };

export function decideBid(input: DecisionInput): Decision {
  const { auction, bidder, now } = input;

  if (auction.status !== 'LIVE') return { accepted: false, reason: 'AUCTION_NOT_LIVE' };
  if (auction.endsAt === null || now >= auction.endsAt) {
    return { accepted: false, reason: 'AUCTION_ENDED' };
  }
  if (bidder.status !== 'ACTIVE') return { accepted: false, reason: 'USER_SUSPENDED' };
  if (bidder.id === auction.sellerId) return { accepted: false, reason: 'OWN_AUCTION' };
  // Card before bidding (P6.2, EC-P6-01): with payments enabled a bidder must have a saved card.
  if (input.paymentsEnabled === true && bidder.hasPaymentMethod !== true) {
    return { accepted: false, reason: 'CARD_REQUIRED' };
  }

  const state: AuctionState = {
    startingPrice: auction.startingPrice,
    currentPrice: auction.currentPrice,
    leaderId: auction.leaderId,
    bids: input.bids,
    maxBids: input.maxBids,
  };
  const action: BidAction =
    input.action.type === 'MANUAL'
      ? { type: 'MANUAL', bidderId: bidder.id, amount: input.action.amount, at: now }
      : { type: 'MAX', bidderId: bidder.id, amount: input.action.amount, at: now };

  const resolution = resolveBid(state, action);
  if (!resolution.accepted) return { accepted: false, reason: resolution.reason };

  const snipe = extendAuction(
    { endsAt: auction.endsAt, extensionCount: auction.extensionCount },
    now,
    input.snipeWindowMs,
    input.snipeMaxExtensions,
  );

  // `seq` is assigned from the persisted counter (not the list length), so it stays gap-free even
  // when earlier bids were cancelled (P5).
  const newBids: NewBidRow[] = resolution.newBids.map((bid, index) => ({
    bidderId: bid.bidderId,
    amount: bid.amount,
    kind: bid.kind,
    seq: auction.bidSeq + index + 1,
  }));

  const maxBid =
    action.type === 'MAX'
      ? (resolution.state.maxBids.find((m) => m.bidderId === bidder.id) ?? null)
      : null;

  return {
    accepted: true,
    newBids,
    currentPrice: resolution.state.currentPrice,
    leaderId: resolution.state.leaderId,
    endsAt: snipe.endsAt,
    extensionCount: snipe.extensionCount,
    extended: snipe.extended,
    maxBid,
  };
}
