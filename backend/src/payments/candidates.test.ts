import { describe, expect, it } from 'vitest';
import { highestBid, rankCandidates, type ValidBid } from './candidates';

const bid = (bidderId: number, amount: number, seq: number): ValidBid => ({
  bidderId,
  amount,
  seq,
});

describe('next-highest-bidder ranking (P6.3, EC-P6-02, EC-P6-10)', () => {
  it('keeps one entry per bidder using their highest valid bid, ordered desc', () => {
    const bids = [
      bid(2, 15_000, 1),
      bid(3, 20_000, 2),
      bid(2, 25_000, 3), // bidder 2's highest
      bid(4, 18_000, 4),
    ];
    const ranked = rankCandidates(bids, { sellerId: 1, reservePrice: null });
    expect(ranked).toEqual([
      { bidderId: 2, amount: 25_000, seq: 3, rank: 1 },
      { bidderId: 3, amount: 20_000, seq: 2, rank: 2 },
      { bidderId: 4, amount: 18_000, seq: 4, rank: 3 },
    ]);
  });

  it('breaks equal highest bids by the earlier seq', () => {
    const bids = [bid(5, 20_000, 7), bid(6, 20_000, 3)];
    const ranked = rankCandidates(bids, { sellerId: 1, reservePrice: null });
    expect(ranked.map((c) => c.bidderId)).toEqual([6, 5]);
  });

  it('skips the seller and excluded bidders (winner, suspended)', () => {
    const bids = [bid(1, 99_000, 1), bid(2, 30_000, 2), bid(3, 25_000, 3), bid(4, 20_000, 4)];
    const ranked = rankCandidates(bids, {
      sellerId: 1,
      excluded: [2, 3],
      reservePrice: null,
    });
    expect(ranked.map((c) => c.bidderId)).toEqual([4]);
  });

  it('drops bidders whose highest bid is below the reserve (EC-P6-03)', () => {
    const bids = [bid(2, 50_000, 1), bid(3, 39_999, 2), bid(4, 40_000, 3)];
    const ranked = rankCandidates(bids, { sellerId: 1, reservePrice: 40_000 });
    expect(ranked.map((c) => [c.bidderId, c.amount])).toEqual([
      [2, 50_000],
      [4, 40_000],
    ]);
  });

  it('returns nothing when every bid is below the reserve', () => {
    const ranked = rankCandidates([bid(2, 10_000, 1)], { sellerId: 1, reservePrice: 20_000 });
    expect(ranked).toEqual([]);
  });
});

describe('highestBid', () => {
  it('returns the maximum amount or null', () => {
    expect(highestBid([])).toBeNull();
    expect(highestBid([bid(2, 5_000, 1), bid(3, 9_000, 2)])).toBe(9_000);
  });
});
