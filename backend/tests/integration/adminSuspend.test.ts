import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, resetState, type Harness } from './support/harness';
import { EMAILS, auth, createLiveAuction, placeBid, tokenFor, userId } from './support/helpers';

/** EV-P5-23 (API level of EV-P5-17): suspend, reinstate and fraud-alert dismissal. */
describe('admin suspend, reinstate and dismiss (EV-P5-23)', () => {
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

  it('suspending a leading max bidder recomputes the auction; their later bids are rejected', async () => {
    const id = await createLiveAuction(h, { startingPrice: 1_000 });
    await placeBid(h, id, EMAILS.bidder1, 1_000);
    await placeBid(h, id, EMAILS.bidder2, 5_000, 'MAX');
    const suspendedId = await userId(h, EMAILS.bidder2);
    // A suspended user cannot log in, so the token must be issued before the suspension.
    const suspendedToken = await tokenFor(h, EMAILS.bidder2);
    expect((await row(id)).leaderId).toBe(suspendedId);
    h.publisher.updates.length = 0;

    const res = await post(`/api/admin/users/${suspendedId}/suspend`, await admin());
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'SUSPENDED', affectedAuctions: [id] });

    const after = await row(id);
    expect(after.leaderId).toBe(await userId(h, EMAILS.bidder1));
    expect(after.currentPrice).toBe(1_000);
    expect(h.publisher.disconnected).toContain(suspendedId);
    expect(h.publisher.updates.at(-1)).toMatchObject({ auctionId: id, price: 1_000 });
    expect(await h.prisma.maxBid.count({ where: { bidderId: suspendedId, active: true } })).toBe(0);

    expect(await placeBid(h, id, EMAILS.bidder2, 9_000)).toMatchObject({
      status: 'REJECTED',
      reason: 'USER_SUSPENDED',
    });
    const me = await request(h.app)
      .get('/api/me')
      .set(...auth(suspendedToken));
    expect(me.status).toBe(403);
  });

  it('reinstate restores access but keeps the deactivated max bids off (OP-12)', async () => {
    const id = await createLiveAuction(h, { startingPrice: 1_000 });
    await placeBid(h, id, EMAILS.bidder2, 5_000, 'MAX');
    const target = await userId(h, EMAILS.bidder2);
    const as = await admin();
    await post(`/api/admin/users/${target}/suspend`, as);

    const res = await post(`/api/admin/users/${target}/reinstate`, as);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ACTIVE');
    expect(await h.prisma.maxBid.count({ where: { bidderId: target, active: true } })).toBe(0);
    expect((await placeBid(h, id, EMAILS.bidder2, 1_000)).status).toBe('ACCEPTED');
    expect((await post('/api/admin/users/999999/reinstate', as)).status).toBe(404);
    expect((await post('/api/admin/users/999999/suspend', as)).status).toBe(404);
  });

  it('fraud alerts are listed with their explanation and can be dismissed once', async () => {
    const id = await createLiveAuction(h);
    await placeBid(h, id, EMAILS.bidder1, 1_000);
    const alert = await h.prisma.fraudAlert.create({
      data: {
        auctionId: id,
        userId: await userId(h, EMAILS.bidder1),
        score: 0.7,
        signals: [{ rule: 'R1', value: 1, threshold: 0.5, weight: 0.35 }],
        explanation: 'Looks like a shill bidder.',
      },
    });
    const as = await admin();
    const list = await request(h.app)
      .get('/api/admin/fraud-alerts')
      .set(...as);
    expect(list.status).toBe(200);
    expect(list.body.alerts).toHaveLength(1);
    expect(list.body.alerts[0]).toMatchObject({
      id: alert.id,
      explanation: 'Looks like a shill bidder.',
      userName: 'Bidder-1',
      auctionStatus: 'LIVE',
    });
    expect(list.body.alerts[0].leadingBidId).not.toBeNull();

    const dismissed = await post(`/api/admin/fraud-alerts/${alert.id}/dismiss`, as);
    expect(dismissed.body).toEqual({ id: alert.id, status: 'DISMISSED' });
    expect((await post(`/api/admin/fraud-alerts/${alert.id}/dismiss`, as)).status).toBe(404);
    const after = await request(h.app)
      .get('/api/admin/fraud-alerts')
      .set(...as);
    expect(after.body.alerts).toHaveLength(0);
  });
});
