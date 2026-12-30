import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, resetState, type Harness } from './support/harness';
import { EMAILS, createLiveAuction, nextClientBidId, placeBid } from './support/helpers';

/** EV-P2-22: a retried request gets the original ack and never creates a second bid row. */
describe('bid idempotency (EV-P2-22)', () => {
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

  const bidCount = (id: number) => h.prisma.bid.count({ where: { auctionId: id } });

  it('the same clientBidId twice returns the same ack and stores one bid row', async () => {
    const id = await createLiveAuction(h);
    const clientBidId = nextClientBidId();
    const first = await placeBid(h, id, EMAILS.bidder1, 1_000, 'MANUAL', clientBidId);
    const again = await placeBid(h, id, EMAILS.bidder1, 1_000, 'MANUAL', clientBidId);
    expect(first.status).toBe('ACCEPTED');
    expect(again).toEqual(first);
    expect(await bidCount(id)).toBe(1);
    expect(await h.prisma.bidReceipt.count({ where: { auctionId: id } })).toBe(1);
  });

  it('a rejected request is also replayed with its original ack', async () => {
    const id = await createLiveAuction(h);
    const clientBidId = nextClientBidId();
    const first = await placeBid(h, id, EMAILS.bidder1, 10, 'MANUAL', clientBidId);
    expect(first.status).toBe('REJECTED');
    // Even a now-valid amount with the same id returns the stored ack.
    const again = await placeBid(h, id, EMAILS.bidder1, 1_000, 'MANUAL', clientBidId);
    expect(again).toEqual(first);
    expect(await bidCount(id)).toBe(0);
  });

  it('concurrent duplicates of one clientBidId are decided once', async () => {
    const id = await createLiveAuction(h);
    const clientBidId = nextClientBidId();
    const acks = await Promise.all(
      Array.from({ length: 5 }, () =>
        placeBid(h, id, EMAILS.bidder1, 1_000, 'MANUAL', clientBidId),
      ),
    );
    for (const ack of acks) expect(ack).toEqual(acks[0]);
    expect(acks[0].status).toBe('ACCEPTED');
    expect(await bidCount(id)).toBe(1);
  });

  it('the same clientBidId from two different bidders is two independent requests', async () => {
    const id = await createLiveAuction(h);
    const clientBidId = nextClientBidId();
    const a = await placeBid(h, id, EMAILS.bidder1, 1_000, 'MANUAL', clientBidId);
    const b = await placeBid(h, id, EMAILS.bidder2, 1_100, 'MANUAL', clientBidId);
    expect(a.status).toBe('ACCEPTED');
    expect(b.status).toBe('ACCEPTED');
    expect(await bidCount(id)).toBe(2);
  });
});
