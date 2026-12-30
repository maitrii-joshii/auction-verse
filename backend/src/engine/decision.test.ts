import { describe, expect, it } from 'vitest';
import { decideBid, type DecisionInput } from './decision';

const NOW = 1_000_000;

function input(
  over: Partial<DecisionInput> = {},
  auction: Partial<DecisionInput['auction']> = {},
): DecisionInput {
  return {
    auction: {
      status: 'LIVE',
      sellerId: 1,
      startingPrice: 10_000,
      currentPrice: 0,
      leaderId: null,
      endsAt: NOW + 120_000,
      extensionCount: 0,
      bidSeq: 0,
      ...auction,
    },
    bids: [],
    maxBids: [],
    bidder: { id: 2, status: 'ACTIVE' },
    action: { type: 'MANUAL', amount: 10_000 },
    now: NOW,
    snipeWindowMs: 30_000,
    snipeMaxExtensions: 10,
    ...over,
  };
}

describe('decideBid validation', () => {
  it.each(['DRAFT', 'SCHEDULED', 'ENDED', 'CANCELLED'] as const)(
    'rejects %s auctions',
    (status) => {
      expect(decideBid(input({}, { status }))).toEqual({
        accepted: false,
        reason: 'AUCTION_NOT_LIVE',
      });
    },
  );

  it('rejects a bid at or after ends_at, even before the close job ran', () => {
    expect(decideBid(input({ now: NOW + 120_000 }))).toEqual({
      accepted: false,
      reason: 'AUCTION_ENDED',
    });
    expect(decideBid(input({ now: NOW + 120_001 }))).toEqual({
      accepted: false,
      reason: 'AUCTION_ENDED',
    });
  });

  it('rejects suspended bidders (manual and max)', () => {
    const bidder = { id: 2, status: 'SUSPENDED' as const };
    expect(decideBid(input({ bidder }))).toEqual({ accepted: false, reason: 'USER_SUSPENDED' });
    expect(decideBid(input({ bidder, action: { type: 'MAX', amount: 20_000 } }))).toEqual({
      accepted: false,
      reason: 'USER_SUSPENDED',
    });
  });

  it('rejects the seller on their own auction (manual and max)', () => {
    const bidder = { id: 1, status: 'ACTIVE' as const };
    expect(decideBid(input({ bidder }))).toEqual({ accepted: false, reason: 'OWN_AUCTION' });
    expect(decideBid(input({ bidder, action: { type: 'MAX', amount: 20_000 } }))).toEqual({
      accepted: false,
      reason: 'OWN_AUCTION',
    });
  });

  it('rejects amounts below the minimum', () => {
    expect(decideBid(input({ action: { type: 'MANUAL', amount: 9_999 } }))).toEqual({
      accepted: false,
      reason: 'BELOW_MINIMUM',
    });
  });
});

describe('decideBid accepted', () => {
  it('first bid at the starting price gets seq 1 and no extension far from the end', () => {
    const d = decideBid(input());
    expect(d).toMatchObject({
      accepted: true,
      currentPrice: 10_000,
      leaderId: 2,
      extended: false,
      extensionCount: 0,
      endsAt: NOW + 120_000,
      newBids: [{ bidderId: 2, amount: 10_000, kind: 'MANUAL', seq: 1 }],
    });
  });

  it('continues seq from the persisted counter, not the list length', () => {
    const d = decideBid(
      input(
        {
          bids: [{ bidderId: 3, amount: 10_000, kind: 'MANUAL', seq: 5, createdAt: 1 }],
          action: { type: 'MANUAL', amount: 10_500 },
        },
        { currentPrice: 10_000, leaderId: 3, bidSeq: 7 },
      ),
    );
    expect(d.accepted && d.newBids[0].seq).toBe(8);
  });

  it('extends in the snipe window and counts the extension', () => {
    const d = decideBid(input({ now: NOW + 100_000 }));
    expect(d).toMatchObject({
      accepted: true,
      extended: true,
      extensionCount: 1,
      endsAt: NOW + 130_000,
    });
  });

  it('stops extending at the cap but still accepts the bid', () => {
    const d = decideBid(input({ now: NOW + 100_000 }, { extensionCount: 10 }));
    expect(d).toMatchObject({
      accepted: true,
      extended: false,
      extensionCount: 10,
      endsAt: NOW + 120_000,
    });
  });

  it('exactly 30 s left counts as an extension without moving ends_at (OP-1)', () => {
    const d = decideBid(input({ now: NOW + 90_000 }));
    expect(d).toMatchObject({
      accepted: true,
      extended: true,
      extensionCount: 1,
      endsAt: NOW + 120_000,
    });
  });

  it('records the max bid and a start-price leader for a first max bid', () => {
    const d = decideBid(input({ action: { type: 'MAX', amount: 30_000 } }));
    expect(d).toMatchObject({
      accepted: true,
      currentPrice: 10_000,
      leaderId: 2,
      maxBid: { bidderId: 2, amount: 30_000 },
    });
  });

  it('matches the architecture example: A max 300, B max 250 at price 200 -> A leads at 255', () => {
    const d = decideBid(
      input(
        {
          bidder: { id: 3, status: 'ACTIVE' },
          action: { type: 'MAX', amount: 25_000 },
          bids: [{ bidderId: 2, amount: 20_000, kind: 'PROXY', seq: 1, createdAt: 1 }],
          maxBids: [{ bidderId: 2, amount: 30_000, setAt: 1 }],
        },
        { startingPrice: 20_000, currentPrice: 20_000, leaderId: 2, bidSeq: 1 },
      ),
    );
    expect(d).toMatchObject({ accepted: true, currentPrice: 25_500, leaderId: 2 });
  });

  it('rejects the leader raising via a manual bid (ALREADY_LEADING)', () => {
    const d = decideBid(
      input(
        {
          bids: [{ bidderId: 2, amount: 10_000, kind: 'MANUAL', seq: 1, createdAt: 1 }],
          action: { type: 'MANUAL', amount: 20_000 },
        },
        { currentPrice: 10_000, leaderId: 2, bidSeq: 1 },
      ),
    );
    expect(d).toEqual({ accepted: false, reason: 'ALREADY_LEADING' });
  });
});
