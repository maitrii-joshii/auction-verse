import type { AuctionState } from './types';

export function inc(price: number): number {
  if (!Number.isSafeInteger(price) || price < 0) {
    throw new RangeError('price must be a non-negative integer amount in cents');
  }

  if (price < 10_000) return 100;
  if (price < 50_000) return 500;
  if (price < 100_000) return 1_000;
  if (price < 500_000) return 2_500;
  return 10_000;
}

export function minNextBid(
  state: Pick<AuctionState, 'startingPrice' | 'currentPrice' | 'bids'>,
): number {
  if (state.bids.length === 0) return state.startingPrice;
  return state.currentPrice + inc(state.currentPrice);
}
