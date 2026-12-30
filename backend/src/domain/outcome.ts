import type { AuctionState } from './types';

export type AuctionOutcome =
  | { status: 'NO_BIDS'; winnerId: null; finalPrice: null }
  | { status: 'RESERVE_NOT_MET'; winnerId: null; finalPrice: number }
  | { status: 'SOLD'; winnerId: number; finalPrice: number };

export function determineOutcome(
  state: Pick<AuctionState, 'bids' | 'leaderId' | 'currentPrice'>,
  reservePrice: number | null,
): AuctionOutcome {
  if (state.bids.length === 0 || state.leaderId === null) {
    return { status: 'NO_BIDS', winnerId: null, finalPrice: null };
  }

  if (reservePrice !== null && state.currentPrice < reservePrice) {
    return { status: 'RESERVE_NOT_MET', winnerId: null, finalPrice: state.currentPrice };
  }

  return { status: 'SOLD', winnerId: state.leaderId, finalPrice: state.currentPrice };
}
