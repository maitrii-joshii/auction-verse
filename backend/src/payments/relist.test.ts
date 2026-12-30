import { describe, expect, it } from 'vitest';
import { relistSuggestion } from './relist';

describe('relisting suggestion (P6.4, EV-P6-17)', () => {
  it('uses the mean of the highest bid and the comparables median, rounded down', () => {
    expect(relistSuggestion({ highestBid: 10_000, comparablesMedian: 15_001 })).toEqual({
      startPrice: 12_500,
      reserveHint: 15_001,
      highestBid: 10_000,
    });
  });

  it('falls back to the single available input', () => {
    expect(relistSuggestion({ highestBid: 9_000, comparablesMedian: null })).toEqual({
      startPrice: 9_000,
      reserveHint: null,
      highestBid: 9_000,
    });
    expect(relistSuggestion({ highestBid: null, comparablesMedian: 8_000 })).toEqual({
      startPrice: 8_000,
      reserveHint: 8_000,
      highestBid: null,
    });
  });

  it('returns no suggestion when there is neither a bid nor a comparable', () => {
    expect(relistSuggestion({ highestBid: null, comparablesMedian: null })).toEqual({
      startPrice: null,
      reserveHint: null,
      highestBid: null,
    });
  });
});
