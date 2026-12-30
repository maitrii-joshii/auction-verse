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
} from './support/helpers';

/** EV-P6-16 (continued): decline, expiry, suspended runner-up, unsold, and the wallet endpoints. */
describe('payment offers, expiry and wallet with Stripe mocked (EV-P6-16)', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness();
  });
  beforeEach(async () => {
    h.tokens.clear();
    h.stripe.charges.length = 0;
    await resetState(h);
  });
  afterAll(async () => {
    await h.close();
  });

  async function wonBy(winner: string) {
    const id = await createLiveAuction(h, { startingPrice: 1_000 });
    await placeBid(h, id, EMAILS.bidder1, 1_000);
    await placeBid(h, id, winner, 1_100);
    await expireAuction(h, id);
    await h.lifecycle.closeAuction(id);
    return id;
  }

  const attempts = (auctionId: number) =>
    h.prisma.paymentAttempt.findMany({ where: { auctionId }, orderBy: { rank: 'asc' } });
  const start = (auctionId: number) => h.payments.handleJob({ auctionId, action: 'start' });

  it('declining the offer with nobody left ends the flow as unsold', async () => {
    const id = await wonBy(EMAILS.bidder4);
    await start(id);
    const offer = (await attempts(id))[1];
    const token = await tokenFor(h, EMAILS.bidder1);

    const declined = await request(h.app)
      .post(`/api/offers/${offer.id}/decline`)
      .set(...auth(token));
    expect(declined.status).toBe(200);
    expect(declined.body.status).toBe('DECLINED');
    expect((await attempts(id)).map((a) => a.status)).toEqual(['FAILED', 'DECLINED']);
  });

  it('an expired offer is hidden from the wallet and cannot be accepted', async () => {
    const id = await wonBy(EMAILS.bidder4);
    await start(id);
    const offer = (await attempts(id))[1];
    await h.prisma.paymentAttempt.update({
      where: { id: offer.id },
      data: { offerExpiresAt: new Date(Date.now() - 1_000) },
    });

    const token = await tokenFor(h, EMAILS.bidder1);
    const wallet = await request(h.app)
      .get('/api/wallet')
      .set(...auth(token));
    expect(wallet.body.offers).toHaveLength(0);
    const late = await request(h.app)
      .post(`/api/offers/${offer.id}/accept`)
      .set(...auth(token));
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('OFFER_EXPIRED');
    expect((await attempts(id)).map((a) => a.status)).toEqual(['FAILED', 'EXPIRED']);
  });

  it('the expire job expires a due offer and ignores one that is still live', async () => {
    const id = await wonBy(EMAILS.bidder4);
    await start(id);
    const offer = (await attempts(id))[1];
    expect(
      await h.payments.handleJob({ auctionId: id, action: 'expire', attemptId: offer.id }),
    ).toBe('RESCHEDULED');
    await h.prisma.paymentAttempt.update({
      where: { id: offer.id },
      data: { offerExpiresAt: new Date(Date.now() - 1_000) },
    });
    expect(
      await h.payments.handleJob({ auctionId: id, action: 'expire', attemptId: offer.id }),
    ).toBe('EXPIRED');
    expect((await attempts(id)).map((a) => a.status)).toEqual(['FAILED', 'EXPIRED']);
  });

  it('a suspended runner-up is skipped as next-highest bidder', async () => {
    const id = await wonBy(EMAILS.bidder4);
    await h.prisma.user.update({ where: { email: EMAILS.bidder1 }, data: { status: 'SUSPENDED' } });
    await start(id);
    expect((await attempts(id)).map((a) => a.status)).toEqual(['FAILED']);
    expect(h.stripe.charges).toHaveLength(1);
  });

  it('unsold auctions never start a payment', async () => {
    const id = await createLiveAuction(h, { startingPrice: 1_000, reservePrice: 9_000 });
    await placeBid(h, id, EMAILS.bidder1, 1_000);
    await expireAuction(h, id);
    await h.lifecycle.closeAuction(id);
    expect(await start(id)).toBe('SKIPPED');
    expect(await attempts(id)).toHaveLength(0);
    expect(h.stripe.charges).toHaveLength(0);
  });

  it('setup and wallet endpoints work with the fake gateway; sellers are refused', async () => {
    const token = await tokenFor(h, EMAILS.bidder3);
    const setup = await request(h.app)
      .post('/api/payments/setup-intent')
      .set(...auth(token));
    expect(setup.status).toBe(200);
    expect(setup.body).toMatchObject({ available: true, setupIntentId: 'seti_fake' });

    const confirmed = await request(h.app)
      .post('/api/payments/confirm-setup')
      .set(...auth(token))
      .send({ setupIntentId: 'seti_fake' });
    expect(confirmed.body.saved).toBe(true);
    const wallet = await request(h.app)
      .get('/api/wallet')
      .set(...auth(token));
    expect(wallet.body).toMatchObject({ paymentsEnabled: true, hasCard: true });

    const bad = await request(h.app)
      .post('/api/payments/confirm-setup')
      .set(...auth(token))
      .send({});
    expect(bad.status).toBe(400);
    const seller = await tokenFor(h, EMAILS.seller1);
    const refused = await request(h.app)
      .post('/api/payments/setup-intent')
      .set(...auth(seller));
    expect(refused.status).toBe(403);
  });
});
