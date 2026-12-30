import { describe, expect, it } from 'vitest';
import { RateLimiter } from './rateLimit';
import { closeJobId, delayUntil, startJobId } from './jobs';
import {
  auctionCreateSchema,
  auctionScheduleSchema,
  auctionUpdateSchema,
  bidPlaceSchema,
  maxBidSetSchema,
} from './schemas';
import { reserveMet, toAuctionView } from './views';
import type { Auction } from '@prisma/client';

describe('RateLimiter', () => {
  it('allows up to the limit inside the window, then rejects', () => {
    const rl = new RateLimiter(3, 1000);
    expect([1, 2, 3, 4].map(() => rl.allow(7, 100))).toEqual([true, true, true, false]);
  });

  it('is per user and recovers after the window', () => {
    const rl = new RateLimiter(1, 1000);
    expect(rl.allow(1, 0)).toBe(true);
    expect(rl.allow(2, 0)).toBe(true);
    expect(rl.allow(1, 500)).toBe(false);
    expect(rl.allow(1, 1001)).toBe(true);
  });
});

describe('job ids', () => {
  it('are deterministic and BullMQ-safe (no ":" and not plain integers)', () => {
    expect(closeJobId(5, 1234)).toBe(closeJobId(5, 1234));
    expect(closeJobId(5, 1234)).not.toBe(closeJobId(5, 1235));
    for (const id of [closeJobId(5, 1234), startJobId(5)]) {
      expect(id).not.toContain(':');
      expect(Number.isInteger(Number(id))).toBe(false);
    }
  });

  it('delayUntil is never negative', () => {
    expect(delayUntil(100, 500)).toBe(0);
    expect(delayUntil(900, 500)).toBe(400);
  });
});

describe('payload schemas', () => {
  const ok = { auctionId: 1, amount: 1000, clientBidId: 'abcdefgh-1' };
  it('accepts a valid bid', () => {
    expect(bidPlaceSchema.safeParse(ok).success).toBe(true);
    expect(
      maxBidSetSchema.safeParse({ auctionId: 1, maxAmount: 5000, clientBidId: 'abcdefgh-1' })
        .success,
    ).toBe(true);
  });
  it.each([
    { ...ok, amount: 0 },
    { ...ok, amount: -5 },
    { ...ok, amount: 10.5 },
    { ...ok, amount: 2_147_483_648 },
    { ...ok, amount: '1000' },
    { ...ok, clientBidId: 'short' },
    { ...ok, clientBidId: 'bad id with spaces' },
    { ...ok, auctionId: 0 },
    {},
  ])('rejects %j', (payload) => {
    expect(bidPlaceSchema.safeParse(payload).success).toBe(false);
  });

  it('validates auction create / update / schedule bodies', () => {
    const base = { title: 'T', description: 'D', category: 'Art', startingPrice: 100 };
    expect(auctionCreateSchema.safeParse(base).success).toBe(true);
    expect(auctionCreateSchema.safeParse({ ...base, durationSec: 0 }).success).toBe(false);
    expect(auctionCreateSchema.safeParse({ title: 'T' }).success).toBe(false);
    expect(auctionUpdateSchema.safeParse({}).success).toBe(false);
    expect(auctionUpdateSchema.safeParse({ status: 'LIVE' }).success).toBe(false);
    expect(auctionUpdateSchema.safeParse({ reservePrice: null }).success).toBe(true);
    expect(auctionScheduleSchema.safeParse({ durationSec: -1 }).success).toBe(false);
    expect(auctionScheduleSchema.safeParse({ startsAt: 'not a date' }).success).toBe(false);
    expect(
      auctionScheduleSchema.safeParse({ startsAt: '2030-01-01T00:00:00Z', durationSec: 120 })
        .success,
    ).toBe(true);
  });
});

describe('public views never expose the reserve', () => {
  const auction = {
    id: 1,
    sellerId: 1,
    title: 'T',
    description: 'D',
    category: 'Art',
    imageUrls: [],
    startingPrice: 10_000,
    reservePrice: 45_000,
    durationSec: 120,
    status: 'LIVE',
    startsAt: new Date(0),
    endsAt: new Date(1000),
    originalEndsAt: new Date(1000),
    extensionCount: 0,
    currentPrice: 20_000,
    leaderId: 2,
    bidSeq: 3,
    version: 3,
    outcome: null,
    winnerId: null,
    finalPrice: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
  } as unknown as Auction;
  const people = { seller: { displayName: 'S' }, leader: { displayName: 'L' }, winner: null };

  it('has reserveMet only', () => {
    const view = toAuctionView({ ...auction, ...people }, { maxExtensions: 10, serverNow: 5 });
    expect(JSON.stringify(view)).not.toContain('45000');
    expect(view).not.toHaveProperty('reservePrice');
    expect(view.reserveMet).toBe(false);
    expect(view.minNextBid).toBe(20_500);
  });

  it('reserveMet follows the price; null without a reserve; false without bids', () => {
    expect(reserveMet({ reservePrice: 45_000, currentPrice: 45_000, leaderId: 2 })).toBe(true);
    expect(reserveMet({ reservePrice: 45_000, currentPrice: 44_999, leaderId: 2 })).toBe(false);
    expect(reserveMet({ reservePrice: null, currentPrice: 1, leaderId: 2 })).toBeNull();
    expect(reserveMet({ reservePrice: 100, currentPrice: 0, leaderId: null })).toBe(false);
  });

  it('minNextBid is the starting price before the first bid', () => {
    const view = toAuctionView(
      { ...auction, ...people, bidSeq: 0, leaderId: null, currentPrice: 0 },
      { maxExtensions: 10, serverNow: 5 },
    );
    expect(view.minNextBid).toBe(10_000);
  });
});
