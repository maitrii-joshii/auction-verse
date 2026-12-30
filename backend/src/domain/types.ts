export const MAX_AMOUNT_CENTS = 2_147_483_647;

export type BidKind = 'MANUAL' | 'PROXY';

export interface Bid {
  bidderId: number;
  amount: number;
  kind: BidKind;
  createdAt: number;
  seq: number;
}

export interface MaxBid {
  bidderId: number;
  amount: number;
  setAt: number;
}

export interface AuctionState {
  startingPrice: number;
  currentPrice: number;
  leaderId: number | null;
  bids: Bid[];
  maxBids: MaxBid[];
}

export type BidAction =
  | { type: 'MANUAL'; bidderId: number; amount: number; at: number }
  | { type: 'MAX'; bidderId: number; amount: number; at: number };

export type RejectionReason =
  | 'INVALID_AMOUNT'
  | 'INVALID_TIMESTAMP'
  | 'BELOW_MINIMUM'
  | 'ALREADY_LEADING'
  | 'MAX_BID_NOT_RAISED';

export type BidResolution =
  | { accepted: true; state: AuctionState; newBids: Bid[] }
  | { accepted: false; state: AuctionState; reason: RejectionReason };

export function createAuctionState(startingPrice: number): AuctionState {
  if (!isValidAmount(startingPrice)) {
    throw new RangeError('startingPrice must be a positive integer amount in cents');
  }

  return {
    startingPrice,
    currentPrice: 0,
    leaderId: null,
    bids: [],
    maxBids: [],
  };
}

export function isValidAmount(amount: number): boolean {
  return Number.isSafeInteger(amount) && amount > 0 && amount <= MAX_AMOUNT_CENTS;
}
