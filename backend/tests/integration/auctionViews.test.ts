import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, resetState, type Harness } from './support/harness';
import { EMAILS, auth, createLiveAuction, placeBid, tokenFor } from './support/helpers';

/** EV-P2-25 (continued): listings, snapshots, bid history and visibility rules. */
describe('auction listings and snapshots (EV-P2-25)', () => {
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

  it("lists live and upcoming auctions and the seller's own listings", async () => {
    const seller = await tokenFor(h, EMAILS.seller1);
    const bidder = await tokenFor(h, EMAILS.bidder1);
    const liveId = await createLiveAuction(h, { reservePrice: 7_000 });
    const draft = await request(h.app)
      .post('/api/auctions')
      .set(...auth(seller))
      .send({ title: 'Upcoming', description: 'd', category: 'Art', startingPrice: 1_000 });
    const upcoming = draft.body.auction.id as number;
    await request(h.app)
      .post(`/api/auctions/${upcoming}/schedule`)
      .set(...auth(seller))
      .send({ startsAt: new Date(Date.now() + 600_000).toISOString() });

    const live = await request(h.app)
      .get('/api/auctions?status=live')
      .set(...auth(bidder));
    expect(live.status).toBe(200);
    expect(live.body.auctions.map((a: { id: number }) => a.id)).toEqual([liveId]);

    const soon = await request(h.app)
      .get('/api/auctions?status=upcoming')
      .set(...auth(bidder));
    expect(soon.body.auctions.map((a: { id: number }) => a.id)).toEqual([upcoming]);
    const bad = await request(h.app)
      .get('/api/auctions?status=nonsense')
      .set(...auth(bidder));
    expect(bad.status).toBe(400);
    expect((await request(h.app).get('/api/auctions')).status).toBe(401);

    const own = await request(h.app)
      .get('/api/seller/auctions')
      .set(...auth(seller));
    expect(own.status).toBe(200);
    expect(own.body.auctions).toHaveLength(2);
    expect(own.body.auctions.find((a: { id: number }) => a.id === liveId).reservePrice).toBe(7_000);

    const other = await request(h.app)
      .get('/api/seller/auctions')
      .set(...auth(await tokenFor(h, EMAILS.seller2)));
    expect(other.body.auctions).toHaveLength(0);
  });

  it('the snapshot and bid history never expose the reserve or real identities', async () => {
    const liveId = await createLiveAuction(h, { reservePrice: 7_000 });
    await placeBid(h, liveId, EMAILS.bidder1, 1_000);
    const bidder = await tokenFor(h, EMAILS.bidder2);

    const snap = await request(h.app)
      .get(`/api/auctions/${liveId}`)
      .set(...auth(bidder));
    expect(snap.status).toBe(200);
    expect(JSON.stringify(snap.body)).not.toContain('reservePrice');
    expect(snap.body.auction).toMatchObject({
      reserveMet: false,
      currentPrice: 1_000,
      bidCount: 1,
    });
    expect(snap.body.bids[0].bidderAlias).toBe('Bidder-1');

    const history = await request(h.app)
      .get(`/api/auctions/${liveId}/bids`)
      .set(...auth(bidder));
    expect(history.status).toBe(200);
    expect(history.body.bids).toHaveLength(1);
    expect(JSON.stringify(history.body)).not.toContain('bidder1@');

    const missing = await request(h.app)
      .get('/api/auctions/999999')
      .set(...auth(bidder));
    expect(missing.status).toBe(404);
    const garbage = await request(h.app)
      .get('/api/auctions/abc')
      .set(...auth(bidder));
    expect(garbage.status).toBe(404);
  });

  it('a DRAFT is visible only to its seller and admins', async () => {
    const seller = await tokenFor(h, EMAILS.seller1);
    const created = await request(h.app)
      .post('/api/auctions')
      .set(...auth(seller))
      .send({ title: 'Hidden', description: 'd', category: 'Art', startingPrice: 1_000 });
    const id = created.body.auction.id as number;
    const get = (token: string) =>
      request(h.app)
        .get(`/api/auctions/${id}`)
        .set(...auth(token));

    expect((await get(await tokenFor(h, EMAILS.bidder1))).status).toBe(404);
    expect((await get(seller)).status).toBe(200);
    expect((await get(await tokenFor(h, EMAILS.admin))).status).toBe(200);
  });

  it('the audit endpoint is limited to the seller and admins', async () => {
    const liveId = await createLiveAuction(h);
    await placeBid(h, liveId, EMAILS.bidder1, 1_000);
    const audit = (token: string) =>
      request(h.app)
        .get(`/api/auctions/${liveId}/audit`)
        .set(...auth(token));

    expect((await audit(await tokenFor(h, EMAILS.bidder1))).status).toBe(404);
    const res = await audit(await tokenFor(h, EMAILS.seller1));
    expect(res.status).toBe(200);
    expect(res.body.bids).toHaveLength(1);
    expect(res.body.receipts).toHaveLength(1);
  });
});
