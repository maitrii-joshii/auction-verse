import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { extendAuction } from './antiSnipe';
import { inc, minNextBid } from './increments';
import { determineOutcome } from './outcome';
import { replay, replayWithSkips } from './replay';
import { resolveBid } from './resolve';
import { createAuctionState, type AuctionState, type BidAction } from './types';

function accepted(state: AuctionState, action: BidAction): AuctionState {
  const result = resolveBid(state, action);
  if (!result.accepted) throw new Error(`Expected accepted bid, got ${result.reason}`);
  return result.state;
}

function seededRandom(seed: number): (max: number) => number {
  let value = seed;
  return (max) => {
    value = (value * 16_807) % 2_147_483_647;
    return value % max;
  };
}

function ceilingOf(state: AuctionState, bidderId: number): number {
  const manual = state.bids
    .filter((bid) => bid.bidderId === bidderId && bid.kind === 'MANUAL')
    .reduce((highest, bid) => Math.max(highest, bid.amount), 0);
  const max = state.maxBids.find((bid) => bid.bidderId === bidderId)?.amount ?? 0;
  return Math.max(manual, max);
}

describe('rejections leave state unchanged (EV-P1-02, EV-P1-03, EV-P1-17)', () => {
  it('rejects a manual bid of minNext - 1 and returns the same state', () => {
    let state = createAuctionState(20_000);
    state = accepted(state, { type: 'MANUAL', bidderId: 1, amount: 20_000, at: 1 });
    const minimum = minNextBid(state);
    expect(minimum).toBe(20_500);
    const result = resolveBid(state, { type: 'MANUAL', bidderId: 2, amount: minimum - 1, at: 2 });
    expect(result).toMatchObject({ accepted: false, reason: 'BELOW_MINIMUM' });
    expect(result.state).toBe(state);
  });

  it('accepts the first bid exactly at the starting price', () => {
    const result = resolveBid(createAuctionState(12_500), {
      type: 'MANUAL',
      bidderId: 1,
      amount: 12_500,
      at: 1,
    });
    expect(result.accepted).toBe(true);
    expect(result.state.currentPrice).toBe(12_500);
    expect(result.state.leaderId).toBe(1);
  });

  it('rejects a raise of a max bid that is not higher than the existing one', () => {
    let state = createAuctionState(20_000);
    state = accepted(state, { type: 'MAX', bidderId: 1, amount: 30_000, at: 1 });
    const result = resolveBid(state, { type: 'MAX', bidderId: 1, amount: 30_000, at: 2 });
    expect(result).toMatchObject({ accepted: false, reason: 'MAX_BID_NOT_RAISED' });
    expect(result.state).toBe(state);
  });

  it('rejects a non-finite timestamp', () => {
    const state = createAuctionState(10_000);
    const result = resolveBid(state, { type: 'MANUAL', bidderId: 1, amount: 10_000, at: NaN });
    expect(result).toMatchObject({ accepted: false, reason: 'INVALID_TIMESTAMP' });
  });

  it('rejects a leader manual bid even when it is far above their own lead', () => {
    let state = createAuctionState(20_000);
    state = accepted(state, { type: 'MANUAL', bidderId: 1, amount: 20_000, at: 1 });
    const result = resolveBid(state, { type: 'MANUAL', bidderId: 1, amount: 90_000, at: 2 });
    expect(result).toMatchObject({ accepted: false, reason: 'ALREADY_LEADING' });
    expect(result.state).toBe(state);
  });

  it('rejects createAuctionState with an invalid starting price', () => {
    expect(() => createAuctionState(0)).toThrow(RangeError);
    expect(() => createAuctionState(1.5)).toThrow(RangeError);
  });
});

describe('challenger versus leader', () => {
  it('lets a higher max bid win and records the old leader at their ceiling', () => {
    let state = createAuctionState(20_000);
    state = accepted(state, { type: 'MAX', bidderId: 1, amount: 30_000, at: 1 });
    const result = resolveBid(state, { type: 'MAX', bidderId: 2, amount: 40_000, at: 2 });
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    expect(result.state.leaderId).toBe(2);
    expect(result.state.currentPrice).toBe(30_500);
    expect(result.newBids.map(({ bidderId, amount }) => [bidderId, amount])).toEqual([
      [1, 30_000],
      [2, 30_500],
    ]);
  });

  it('lets a manual bid above the leader ceiling take the lead at that amount', () => {
    let state = createAuctionState(20_000);
    state = accepted(state, { type: 'MAX', bidderId: 1, amount: 30_000, at: 1 });
    const result = resolveBid(state, { type: 'MANUAL', bidderId: 2, amount: 35_000, at: 2 });
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    expect(result.state.leaderId).toBe(2);
    expect(result.state.currentPrice).toBe(35_000);
  });

  it('keeps the earlier equal max and records both bids at the shared ceiling', () => {
    let state = createAuctionState(20_000);
    state = accepted(state, { type: 'MAX', bidderId: 1, amount: 30_000, at: 1 });
    const result = resolveBid(state, { type: 'MAX', bidderId: 2, amount: 30_000, at: 2 });
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    expect(result.newBids.map(({ bidderId, amount }) => [bidderId, amount])).toEqual([
      [2, 30_000],
      [1, 30_000],
    ]);
  });

  it('lets a max bid at the minimum next bid overtake a manual leader', () => {
    let state = createAuctionState(20_000);
    state = accepted(state, { type: 'MANUAL', bidderId: 1, amount: 20_000, at: 1 });
    const result = resolveBid(state, { type: 'MAX', bidderId: 2, amount: 20_500, at: 2 });
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    expect(result.state.leaderId).toBe(2);
    expect(result.state.currentPrice).toBe(20_500);
  });

  it('does not mutate its input state', () => {
    let state = createAuctionState(20_000);
    state = accepted(state, { type: 'MAX', bidderId: 1, amount: 30_000, at: 1 });
    const snapshot = structuredClone(state);
    resolveBid(state, { type: 'MANUAL', bidderId: 2, amount: 25_000, at: 2 });
    resolveBid(state, { type: 'MAX', bidderId: 3, amount: 50_000, at: 3 });
    resolveBid(state, { type: 'MAX', bidderId: 1, amount: 60_000, at: 4 });
    expect(state).toEqual(snapshot);
  });
});

describe('anti-sniping edge cases', () => {
  it('does not extend at or after the deadline', () => {
    const result = extendAuction({ endsAt: 100_000, extensionCount: 0 }, 100_000);
    expect(result).toEqual({ endsAt: 100_000, extensionCount: 0, extended: false });
  });

  it('extends to now + window inside the window and counts the extension', () => {
    const result = extendAuction({ endsAt: 100_000, extensionCount: 3 }, 90_000);
    expect(result).toEqual({ endsAt: 120_000, extensionCount: 4, extended: true });
  });

  it('stops after exactly the cap number of extensions', () => {
    let state = { endsAt: 100_000, extensionCount: 0 };
    let now = 90_000;
    for (let i = 0; i < 15; i += 1) {
      const result = extendAuction(state, now, 30_000, 10);
      state = { endsAt: result.endsAt, extensionCount: result.extensionCount };
      now = state.endsAt - 1_000;
    }
    expect(state.extensionCount).toBe(10);
  });

  it('throws on invalid configuration', () => {
    expect(() => extendAuction({ endsAt: NaN, extensionCount: 0 }, 1)).toThrow(RangeError);
    expect(() => extendAuction({ endsAt: 10, extensionCount: -1 }, 1)).toThrow(RangeError);
    expect(() => extendAuction({ endsAt: 10, extensionCount: 0 }, 1, 0)).toThrow(RangeError);
  });
});

describe('outcomes', () => {
  it('returns NO_BIDS even when a reserve exists', () => {
    expect(determineOutcome(createAuctionState(10_000), 50_000)).toMatchObject({
      status: 'NO_BIDS',
      winnerId: null,
      finalPrice: null,
    });
  });
  it('returns RESERVE_NOT_MET without a winner', () => {
    let state = createAuctionState(10_000);
    state = accepted(state, { type: 'MAX', bidderId: 1, amount: 20_000, at: 1 });
    expect(determineOutcome(state, 50_000)).toEqual({
      status: 'RESERVE_NOT_MET',
      winnerId: null,
      finalPrice: 10_000,
    });
  });
});

describe('randomized invariants and replay consistency (fixed seed)', () => {
  it('keeps price monotonic, seq contiguous and price within the leader ceiling', () => {
    const random = seededRandom(42);

    for (let run = 0; run < 50; run += 1) {
      const startingPrice = 100 * (random(500) + 1);
      let state = createAuctionState(startingPrice);
      const actions: BidAction[] = [];
      let previousPrice = 0;

      for (let step = 0; step < 40; step += 1) {
        const bidderId = random(6) + 1;
        const minimum = minNextBid(state);
        const type = random(2) === 0 ? 'MANUAL' : 'MAX';
        const amount = minimum + random(20) * inc(minimum) + random(3) * 7;
        const action: BidAction = { type, bidderId, amount, at: step + 1 };
        const result = resolveBid(state, action);
        if (!result.accepted) {
          expect(result.state).toBe(state);
          continue;
        }

        state = result.state;
        actions.push(action);

        expect(state.currentPrice).toBeGreaterThanOrEqual(previousPrice);
        previousPrice = state.currentPrice;
        state.bids.forEach((bid, index) => expect(bid.seq).toBe(index + 1));
        expect(state.currentPrice).toBeGreaterThanOrEqual(startingPrice);

        const leaderId = state.leaderId;
        expect(leaderId).not.toBeNull();
        if (leaderId === null) continue;
        const leaderCeiling = ceilingOf(state, leaderId);
        expect(state.currentPrice).toBeLessThanOrEqual(leaderCeiling);
        expect(state.bids[state.bids.length - 1].bidderId).toBe(leaderId);
        expect(state.bids[state.bids.length - 1].amount).toBe(state.currentPrice);
        for (const other of new Set(state.bids.map((bid) => bid.bidderId))) {
          if (other !== leaderId) {
            // §5.1 step 3: a non-leader ceiling may only exceed the leader's when it is
            // below the next valid bid (price + inc(price)), i.e. it cannot place a bid.
            const otherCeiling = ceilingOf(state, other);
            if (otherCeiling > leaderCeiling) {
              expect(otherCeiling).toBeLessThan(state.currentPrice + inc(state.currentPrice));
            }
          }
        }
      }

      const replayed = replay(startingPrice, actions);
      expect(replayed.currentPrice).toBe(state.currentPrice);
      expect(replayed.leaderId).toBe(state.leaderId);
      expect(replayed.bids).toEqual(state.bids);
      expect(replayed).toEqual(state);
    }
  });
});

describe('replay helpers', () => {
  it('strict replay throws on an invalid history', () => {
    expect(() =>
      replay(10_000, [
        { type: 'MANUAL', bidderId: 1, amount: 10_000, at: 1 },
        { type: 'MANUAL', bidderId: 1, amount: 11_000, at: 2 },
      ]),
    ).toThrow(/ALREADY_LEADING/);
  });

  it('tolerant replay skips actions that became invalid after removing one', () => {
    const actions: BidAction[] = [
      { type: 'MANUAL', bidderId: 1, amount: 10_000, at: 1 },
      { type: 'MANUAL', bidderId: 2, amount: 10_500, at: 2 },
      { type: 'MANUAL', bidderId: 1, amount: 11_000, at: 3 },
    ];
    const full = replay(10_000, actions);
    expect(full.leaderId).toBe(1);
    expect(full.currentPrice).toBe(11_000);

    const withoutBidder2 = replayWithSkips(10_000, [actions[0], actions[2]]);
    expect(withoutBidder2.state.leaderId).toBe(1);
    expect(withoutBidder2.state.currentPrice).toBe(10_000);
    expect(withoutBidder2.skipped).toEqual([
      { index: 1, action: actions[2], reason: 'ALREADY_LEADING' },
    ]);
  });

  it('replay of an empty history is the initial state', () => {
    expect(replay(10_000, [])).toEqual(createAuctionState(10_000));
  });
});

describe('domain purity (no I/O, no clock, no external imports)', () => {
  const dir = __dirname;
  const sources = readdirSync(dir).filter(
    (file) => file.endsWith('.ts') && !file.includes('.test.'),
  );

  it('has source files to check', () => {
    expect(sources.length).toBeGreaterThanOrEqual(6);
  });

  it.each(sources)('%s imports only relative modules and uses no clock/random/env', (file) => {
    const content = readFileSync(join(dir, file), 'utf8');
    const imports = [...content.matchAll(/from\s+'([^']+)'/g)].map((match) => match[1]);
    for (const specifier of imports) expect(specifier.startsWith('./')).toBe(true);
    expect(content).not.toMatch(/Date\.now|new Date|performance\.now|Math\.random|process\.env/);
    expect(content).not.toMatch(/prisma|ioredis|socket\.io|fetch\(/i);
  });

  it('uses no floating-point rounding helpers', () => {
    for (const file of sources) {
      const content = readFileSync(join(dir, file), 'utf8');
      expect(content).not.toMatch(/Math\.(round|floor|ceil)|toFixed|parseFloat/);
    }
  });
});
