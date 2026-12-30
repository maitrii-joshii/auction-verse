import { inc, minNextBid } from './increments';
import {
  isValidAmount,
  type AuctionState,
  type Bid,
  type BidAction,
  type BidResolution,
  type MaxBid,
  type RejectionReason,
} from './types';

interface Ceiling {
  bidderId: number;
  amount: number;
  setAt: number;
}

function appendBid(
  state: AuctionState,
  bidderId: number,
  amount: number,
  kind: Bid['kind'],
  createdAt: number,
): Bid {
  const bid = {
    bidderId,
    amount,
    kind,
    createdAt,
    seq: state.bids.length + 1,
  };
  state.bids.push(bid);
  return bid;
}

/**
 * Ceiling per bidder = max(highest manual bid, active max bid). `setAt` is the time that
 * ceiling amount was first set (earliest wins on ties). Single pass: O(bids + maxBids).
 */
function buildCeilings(state: AuctionState): Map<number, Ceiling> {
  const result = new Map<number, Ceiling>();
  const consider = (bidderId: number, amount: number, setAt: number): void => {
    const current = result.get(bidderId);
    if (
      !current ||
      amount > current.amount ||
      (amount === current.amount && setAt < current.setAt)
    ) {
      result.set(bidderId, { bidderId, amount, setAt });
    }
  };

  for (const bid of state.bids) {
    if (bid.kind === 'MANUAL') consider(bid.bidderId, bid.amount, bid.createdAt);
  }
  for (const maxBid of state.maxBids) {
    consider(maxBid.bidderId, maxBid.amount, maxBid.setAt);
  }
  return result;
}

function reject(state: AuctionState, reason: RejectionReason): BidResolution {
  return { accepted: false, state, reason };
}

function resolveCompetition(state: AuctionState, at: number, newBids: Bid[]): void {
  if (state.leaderId === null) return;

  const all = buildCeilings(state);
  const leader = all.get(state.leaderId);
  if (!leader) return;

  let challenger: Ceiling | undefined;
  for (const candidate of all.values()) {
    if (candidate.bidderId === state.leaderId) continue;
    if (
      !challenger ||
      candidate.amount > challenger.amount ||
      (candidate.amount === challenger.amount && candidate.setAt < challenger.setAt)
    ) {
      challenger = candidate;
    }
  }

  if (!challenger || challenger.amount < state.currentPrice + inc(state.currentPrice)) return;

  const oldPrice = state.currentPrice;
  const challengerWins =
    challenger.amount > leader.amount ||
    (challenger.amount === leader.amount && challenger.setAt < leader.setAt);

  if (challengerWins) {
    const price = Math.min(challenger.amount, leader.amount + inc(leader.amount));
    if (leader.amount > oldPrice) {
      newBids.push(appendBid(state, leader.bidderId, leader.amount, 'PROXY', at));
    }
    newBids.push(appendBid(state, challenger.bidderId, price, 'PROXY', at));
    state.currentPrice = price;
    state.leaderId = challenger.bidderId;
    return;
  }

  const price = Math.min(leader.amount, challenger.amount + inc(challenger.amount));
  newBids.push(appendBid(state, challenger.bidderId, challenger.amount, 'PROXY', at));
  newBids.push(appendBid(state, leader.bidderId, price, 'PROXY', at));
  state.currentPrice = price;
}

function upsertMaxBid(state: AuctionState, bidderId: number, amount: number, setAt: number): void {
  const existing = state.maxBids.find((bid) => bid.bidderId === bidderId);
  const next: MaxBid = { bidderId, amount, setAt };
  if (existing) {
    state.maxBids = state.maxBids.map((bid) => (bid.bidderId === bidderId ? next : bid));
  } else {
    state.maxBids = [...state.maxBids, next];
  }
}

export function resolveBid(state: AuctionState, action: BidAction): BidResolution {
  if (!isValidAmount(action.amount)) return reject(state, 'INVALID_AMOUNT');
  if (!Number.isFinite(action.at)) return reject(state, 'INVALID_TIMESTAMP');

  const minimum = minNextBid(state);
  if (action.amount < minimum) return reject(state, 'BELOW_MINIMUM');

  if (action.type === 'MANUAL') {
    if (state.leaderId === action.bidderId) return reject(state, 'ALREADY_LEADING');

    const nextState: AuctionState = { ...state, bids: [...state.bids] };
    const newBids: Bid[] = [];
    newBids.push(appendBid(nextState, action.bidderId, action.amount, 'MANUAL', action.at));
    nextState.currentPrice = action.amount;
    nextState.leaderId = action.bidderId;
    resolveCompetition(nextState, action.at, newBids);
    return { accepted: true, state: nextState, newBids };
  }

  const existingMax = state.maxBids.find((bid) => bid.bidderId === action.bidderId);
  if (existingMax && action.amount <= existingMax.amount) {
    return reject(state, 'MAX_BID_NOT_RAISED');
  }

  const nextState: AuctionState = {
    ...state,
    bids: [...state.bids],
    maxBids: [...state.maxBids],
  };
  const newBids: Bid[] = [];
  upsertMaxBid(nextState, action.bidderId, action.amount, action.at);

  if (nextState.leaderId === null) {
    nextState.currentPrice = nextState.startingPrice;
    nextState.leaderId = action.bidderId;
    newBids.push(
      appendBid(nextState, action.bidderId, nextState.startingPrice, 'PROXY', action.at),
    );
  } else if (nextState.leaderId !== action.bidderId) {
    resolveCompetition(nextState, action.at, newBids);
  }

  return { accepted: true, state: nextState, newBids };
}
