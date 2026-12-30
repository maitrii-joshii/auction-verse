import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, resetState, type Harness } from './support/harness';
import { EMAILS, botEmail, createLiveAuction, nextClientBidId, placeBid } from './support/helpers';

/** EV-P2-23: parallel bids on one auction are serialized by the row lock. */
describe('concurrent bids on one auction (EV-P2-23)', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness();
  });
  beforeEach(async () => {
    await resetState(h);
  });
  afterAll(async () => {
    await h.close();
  });

  it('40 parallel bids: one ack each, seq 1..N with no gaps, prices never go down', async () => {
    const id = await createLiveAuction(h, { startingPrice: 1_000, durationSec: 600 });
    const bots = 40;
    const acks = await Promise.all(
      Array.from({ length: bots }, (_, i) => {
        const kind = i % 2 === 0 ? 'MAX' : 'MANUAL';
        const amount = 1_000 + (i + 1) * 100;
        return placeBid(h, id, botEmail(i + 1), amount, kind, nextClientBidId());
      }),
    );

    expect(acks).toHaveLength(bots);
    expect(acks.every((a) => a.status === 'ACCEPTED' || a.status === 'REJECTED')).toBe(true);
    expect(acks.some((a) => a.status === 'ACCEPTED')).toBe(true);
    for (const ack of acks) if (ack.status === 'REJECTED') expect(ack.reason).toBe('BELOW_MINIMUM');

    const bids = await h.prisma.bid.findMany({ where: { auctionId: id }, orderBy: { seq: 'asc' } });
    expect(bids.length).toBeGreaterThan(0);
    bids.forEach((b, i) => expect(b.seq).toBe(i + 1));
    for (let i = 1; i < bids.length; i++) {
      expect(bids[i].amount).toBeGreaterThanOrEqual(bids[i - 1].amount);
    }

    const auction = await h.prisma.auction.findUniqueOrThrow({ where: { id } });
    expect(auction.bidSeq).toBe(bids.length);
    expect(auction.currentPrice).toBe(bids[bids.length - 1].amount);
    expect(auction.leaderId).toBe(bids[bids.length - 1].bidderId);

    // Every ack has a stored receipt, and accepted acks are the ones that produced bid rows.
    expect(await h.prisma.bidReceipt.count({ where: { auctionId: id } })).toBe(bots);
    const accepted = acks.filter((a) => a.status === 'ACCEPTED').length;
    const stamped = bids.filter((b) => b.clientBidId !== null).length;
    expect(stamped).toBe(accepted);
  });

  it('parallel manual bids at the same amount: exactly one wins, the rest are rejected', async () => {
    const id = await createLiveAuction(h, { startingPrice: 1_000 });
    const acks = await Promise.all(
      [EMAILS.bidder1, EMAILS.bidder2, EMAILS.bidder3, EMAILS.bidder4].map((email) =>
        placeBid(h, id, email, 1_000),
      ),
    );
    expect(acks.filter((a) => a.status === 'ACCEPTED')).toHaveLength(1);
    expect(
      acks.filter((a) => a.status === 'REJECTED').every((a) => a.reason === 'BELOW_MINIMUM'),
    ).toBe(true);
    expect(await h.prisma.bid.count({ where: { auctionId: id } })).toBe(1);
  });
});
