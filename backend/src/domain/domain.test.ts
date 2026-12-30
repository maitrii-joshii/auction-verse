import { describe, expect, it } from 'vitest';
import { extendAuction } from './antiSnipe';
import { inc, minNextBid } from './increments';
import { determineOutcome } from './outcome';
import { replay } from './replay';
import { resolveBid } from './resolve';
import { createAuctionState, type AuctionState, type BidAction } from './types';

function accepted(state: AuctionState, action: BidAction): AuctionState {
  const result = resolveBid(state, action);
  expect(result.accepted).toBe(true);
  if (!result.accepted) throw new Error(`Expected accepted bid, got ${result.reason}`);
  return result.state;
}

describe('increment bands and minimum bids', () => {
  it.each([
    [0, 100],
    [9_999, 100],
    [10_000, 500],
    [49_999, 500],
    [50_000, 1_000],
    [99_999, 1_000],
    [100_000, 2_500],
    [499_999, 2_500],
    [500_000, 10_000],
  ])('uses the increment band for %i cents', (price, expected) => {
    expect(inc(price)).toBe(expected);
  });

  it('uses the starting price for the first bid', () => {
    expect(minNextBid(createAuctionState(12_500))).toBe(12_500);
  });
});

describe('bid resolution', () => {
  it('rejects invalid and below-minimum amounts without changing state', () => {
    const state = createAuctionState(10_000);
    for (const amount of [0, -1, 10_000.5, 2_147_483_648]) {
      const result = resolveBid(state, { type: 'MANUAL', bidderId: 1, amount, at: 1 });
      expect(result).toMatchObject({ accepted: false, reason: 'INVALID_AMOUNT' });
      expect(result.state).toBe(state);
    }
    const below = resolveBid(state, { type: 'MANUAL', bidderId: 1, amount: 9_999, at: 1 });
    expect(below).toMatchObject({ accepted: false, reason: 'BELOW_MINIMUM' });
    expect(below.state).toBe(state);
  });

  it('resolves equal maximums in favor of the earlier max bid', () => {
    let state = createAuctionState(20_000);
    state = accepted(state, { type: 'MAX', bidderId: 1, amount: 30_000, at: 1 });
    state = accepted(state, { type: 'MAX', bidderId: 2, amount: 30_000, at: 2 });
    expect(state.leaderId).toBe(1);
    expect(state.currentPrice).toBe(30_000);
  });

  it('raises a leader maximum without adding bids or changing the price', () => {
    let state = createAuctionState(20_000);
    state = accepted(state, { type: 'MAX', bidderId: 1, amount: 30_000, at: 1 });
    const previousBids = state.bids;
    const result = resolveBid(state, { type: 'MAX', bidderId: 1, amount: 40_000, at: 2 });
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    expect(result.state.currentPrice).toBe(20_000);
    expect(result.state.leaderId).toBe(1);
    expect(result.state.bids).toEqual(previousBids);
    expect(result.state.maxBids[0].amount).toBe(40_000);
  });

  it('records a manual bid and the leader proxy response', () => {
    let state = createAuctionState(20_000);
    state = accepted(state, { type: 'MAX', bidderId: 1, amount: 30_000, at: 1 });
    const result = resolveBid(state, { type: 'MANUAL', bidderId: 2, amount: 25_000, at: 2 });
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    expect(result.state.leaderId).toBe(1);
    expect(result.state.currentPrice).toBe(25_500);
    expect(result.newBids.map(({ bidderId, amount, kind }) => [bidderId, amount, kind])).toEqual([
      [2, 25_000, 'MANUAL'],
      [1, 25_500, 'PROXY'],
    ]);
  });

  it('caps the price at the higher ceiling when ceilings are within one increment', () => {
    let state = createAuctionState(20_000);
    state = accepted(state, { type: 'MAX', bidderId: 1, amount: 30_000, at: 1 });
    state = accepted(state, { type: 'MAX', bidderId: 2, amount: 29_800, at: 2 });
    expect(state.leaderId).toBe(1);
    expect(state.currentPrice).toBe(30_000);
  });

  it('rejects a max bid below the minimum next bid', () => {
    const result = resolveBid(createAuctionState(10_000), {
      type: 'MAX',
      bidderId: 1,
      amount: 9_999,
      at: 1,
    });
    expect(result).toMatchObject({ accepted: false, reason: 'BELOW_MINIMUM' });
  });

  it('rejects manual bids by the current leader', () => {
    let state = createAuctionState(20_000);
    state = accepted(state, { type: 'MAX', bidderId: 1, amount: 30_000, at: 1 });
    const result = resolveBid(state, { type: 'MANUAL', bidderId: 1, amount: 25_000, at: 2 });
    expect(result).toMatchObject({ accepted: false, reason: 'ALREADY_LEADING', state });
  });

  it('accepts the worked example: B bids 25,000 and A leads at 25,500', () => {
    let state = createAuctionState(20_000);
    state = accepted(state, { type: 'MAX', bidderId: 1, amount: 30_000, at: 1 });
    state = accepted(state, { type: 'MAX', bidderId: 2, amount: 25_000, at: 2 });
    expect(state.leaderId).toBe(1);
    expect(state.currentPrice).toBe(25_500);
    expect(state.bids.slice(-2).map(({ bidderId, amount }) => [bidderId, amount])).toEqual([
      [2, 25_000],
      [1, 25_500],
    ]);
  });
});

describe('anti-sniping', () => {
  it.each([
    [30_000, 100_000, true],
    [29_999, 100_001, true],
    [30_001, 100_000, false],
  ])('handles a bid with %i ms remaining', (remaining, expectedEnd, extended) => {
    const result = extendAuction({ endsAt: 100_000, extensionCount: 0 }, 100_000 - remaining);
    expect(result.endsAt).toBe(expectedEnd);
    expect(result.extended).toBe(extended);
    expect(result.extensionCount).toBe(extended ? 1 : 0);
  });

  it('counts an extension at the exact window boundary and respects the cap', () => {
    const atBoundary = extendAuction({ endsAt: 100_000, extensionCount: 9 }, 70_000, 30_000, 10);
    expect(atBoundary).toEqual({ endsAt: 100_000, extensionCount: 10, extended: true });
    const capped = extendAuction({ endsAt: 100_000, extensionCount: 10 }, 99_999, 30_000, 10);
    expect(capped).toEqual({ endsAt: 100_000, extensionCount: 10, extended: false });
  });
});

describe('auction outcomes', () => {
  it('returns NO_BIDS without a winner', () => {
    expect(determineOutcome(createAuctionState(10_000), null)).toEqual({
      status: 'NO_BIDS',
      winnerId: null,
      finalPrice: null,
    });
  });

  it('uses reserve equality as SOLD and a lower price as RESERVE_NOT_MET', () => {
    const state = accepted(createAuctionState(10_000), {
      type: 'MANUAL',
      bidderId: 1,
      amount: 10_000,
      at: 1,
    });
    expect(determineOutcome(state, 10_000)).toEqual({
      status: 'SOLD',
      winnerId: 1,
      finalPrice: 10_000,
    });
    expect(determineOutcome(state, 10_001)).toEqual({
      status: 'RESERVE_NOT_MET',
      winnerId: null,
      finalPrice: 10_000,
    });
    expect(determineOutcome(state, null)).toMatchObject({ status: 'SOLD', winnerId: 1 });
  });
});

describe('replay', () => {
  it('matches step-by-step state for deterministic randomized action sequences', () => {
    let seed = 73_129;
    const random = (max: number) => {
      seed = (seed * 16_807) % 2_147_483_647;
      return seed % max;
    };

    for (let run = 0; run < 20; run += 1) {
      const actions: BidAction[] = [];
      let state = createAuctionState(10_000);

      for (let index = 0; index < 30; index += 1) {
        const bidderId = random(5) + 1;
        const minimum = minNextBid(state);
        const existingMax = state.maxBids.find((bid) => bid.bidderId === bidderId)?.amount ?? 0;
        const amount = Math.max(minimum, existingMax + 1) + random(5_000);
        const type = random(2) === 0 && state.leaderId !== bidderId ? 'MANUAL' : 'MAX';
        const action: BidAction = {
          type,
          bidderId,
          amount: type === 'MAX' ? amount : minimum + random(5_000),
          at: index + 1,
        };
        const result = resolveBid(state, action);
        if (result.accepted) {
          state = result.state;
          actions.push(action);
        }
      }

      expect(replay(10_000, actions)).toEqual(state);
    }
  });
});
