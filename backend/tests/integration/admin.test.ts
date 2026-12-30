import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, resetState, type Harness } from './support/harness';
import {
  EMAILS,
  auth,
  createLiveAuction,
  expireAuction,
  placeBid,
  tokenFor,
  userId,
} from './support/helpers';

/** EV-P5-23 (API level of EV-P5-15): admin cancel of a bid, and the admin-only guard. */
describe('admin bid cancellation (EV-P5-23)', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness();
  });
  beforeEach(async () => {
    h.tokens.clear();
    await resetState(h);
  });
  afterAll(async () => {
    await h.close();
  });

  const admin = async () => auth(await tokenFor(h, EMAILS.admin));
  const post = (url: string, as: [string, string]) =>
    request(h.app)
      .post(url)
      .set(...as);
  const row = (id: number) => h.prisma.auction.findUniqueOrThrow({ where: { id } });

  it('only an admin can use the admin API', async () => {
    const bidder = auth(await tokenFor(h, EMAILS.bidder1));
    const seller = auth(await tokenFor(h, EMAILS.seller1));
    for (const as of [bidder, seller]) {
      expect((await post('/api/admin/bids/1/cancel', as)).status).toBe(403);
      expect((await post('/api/admin/users/1/suspend', as)).status).toBe(403);
      expect((await post('/api/admin/users/1/reinstate', as)).status).toBe(403);
      expect((await post('/api/admin/fraud-alerts/1/dismiss', as)).status).toBe(403);
    }
    expect((await request(h.app).post('/api/admin/bids/1/cancel')).status).toBe(401);
  });

  it('cancelling the leading bid recomputes price and leader, bumps the version and broadcasts', async () => {
    const id = await createLiveAuction(h, { startingPrice: 1_000 });
    await placeBid(h, id, EMAILS.bidder1, 1_000);
    await placeBid(h, id, EMAILS.bidder2, 1_100);
    const leading = await h.prisma.bid.findFirstOrThrow({
      where: { auctionId: id, bidderId: await userId(h, EMAILS.bidder2) },
    });
    const before = await row(id);
    h.publisher.updates.length = 0;

    const res = await post(`/api/admin/bids/${leading.id}/cancel`, await admin());
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ changed: true, auctionId: id, price: 1_000 });

    const after = await row(id);
    expect(after.currentPrice).toBe(1_000);
    expect(after.leaderId).toBe(await userId(h, EMAILS.bidder1));
    expect(after.version).toBe(before.version + 1);
    expect(h.publisher.updates.at(-1)).toMatchObject({ price: 1_000, version: after.version });
    expect(h.publisher.cancelled).toEqual([
      { auctionId: id, bidId: leading.id, version: after.version, reason: 'ADMIN_CANCEL' },
    ]);
    const stored = await h.prisma.bid.findUniqueOrThrow({ where: { id: leading.id } });
    expect(stored.status).toBe('CANCELLED');

    // The next bid keeps `seq` gap-free after the cancellation.
    const next = await placeBid(h, id, EMAILS.bidder3, 1_100);
    expect(next).toMatchObject({ status: 'ACCEPTED', seq: 3 });
  });

  it('cancelling twice is a no-op; unknown bids are 404; ended auctions are 409', async () => {
    const id = await createLiveAuction(h);
    await placeBid(h, id, EMAILS.bidder1, 1_000);
    const bid = await h.prisma.bid.findFirstOrThrow({ where: { auctionId: id } });
    const as = await admin();

    expect((await post(`/api/admin/bids/${bid.id}/cancel`, as)).body.changed).toBe(true);
    const version = (await row(id)).version;
    const again = await post(`/api/admin/bids/${bid.id}/cancel`, as);
    expect(again.status).toBe(200);
    expect(again.body.changed).toBe(false);
    expect((await row(id)).version).toBe(version);

    expect((await post('/api/admin/bids/999999/cancel', as)).status).toBe(404);

    const endedId = await createLiveAuction(h);
    await placeBid(h, endedId, EMAILS.bidder1, 1_000);
    const endedBid = await h.prisma.bid.findFirstOrThrow({ where: { auctionId: endedId } });
    await expireAuction(h, endedId);
    await h.lifecycle.closeAuction(endedId);
    const res = await post(`/api/admin/bids/${endedBid.id}/cancel`, as);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('BID_CANNOT_BE_CANCELLED');
  });
});
