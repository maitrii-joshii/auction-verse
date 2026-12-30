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

/** EV-P6-16 (and EV-P7-02): payment fallback with Stripe replaced by an in-memory fake. */
describe('payment fallback with Stripe mocked (EV-P6-16)', () => {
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

  /** bidder1 bids first, `winner` outbids them; the auction is closed. */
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

  it('a winner with a working card is charged once; a retried job never charges again', async () => {
    const id = await wonBy(EMAILS.bidder2);
    expect(await start(id)).toBe('SUCCEEDED');

    const rows = await attempts(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      rank: 1,
      status: 'SUCCEEDED',
      amount: 1_100,
      bidderId: await userId(h, EMAILS.bidder2),
    });
    expect(h.stripe.charges).toHaveLength(1);
    expect(h.stripe.charges[0].idempotencyKey).toBe(`payment_attempt:${rows[0].id}`);

    expect(await start(id)).toBe('ALREADY_SUCCEEDED');
    expect(h.stripe.charges).toHaveLength(1);
    expect(await attempts(id)).toHaveLength(1);
  });

  it('rank 1 fails → rank 2 is OFFERED → accepting charges them and succeeds', async () => {
    const id = await wonBy(EMAILS.bidder4);
    expect(await start(id)).toBe('FAILED');

    const [first, second] = await attempts(id);
    expect(first).toMatchObject({
      rank: 1,
      status: 'FAILED',
      bidderId: await userId(h, EMAILS.bidder4),
    });
    expect(second).toMatchObject({
      rank: 2,
      status: 'OFFERED',
      amount: 1_000,
      bidderId: await userId(h, EMAILS.bidder1),
    });
    expect(second.offerExpiresAt!.getTime()).toBeGreaterThan(Date.now());

    const token = await tokenFor(h, EMAILS.bidder1);
    const wallet = await request(h.app)
      .get('/api/wallet')
      .set(...auth(token));
    expect(wallet.status).toBe(200);
    expect(wallet.body.offers).toHaveLength(1);
    expect(wallet.body.offers[0]).toMatchObject({ id: second.id, auctionId: id, amount: 1_000 });

    const accept = () =>
      request(h.app)
        .post(`/api/offers/${second.id}/accept`)
        .set(...auth(token));
    const accepted = await accept();
    expect(accepted.status).toBe(200);
    expect(accepted.body.status).toBe('SUCCEEDED');
    expect((await attempts(id)).map((a) => a.status)).toEqual(['FAILED', 'SUCCEEDED']);

    // The fallback buyer becomes the auction's winner at their own bid (P6.3).
    const auction = await h.prisma.auction.findUniqueOrThrow({ where: { id } });
    expect(auction.winnerId).toBe(await userId(h, EMAILS.bidder1));
    expect(auction.finalPrice).toBe(1_000);

    const again = await accept();
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('OFFER_NOT_ACTIVE');
  });

  it('only the offered bidder can accept or decline an offer', async () => {
    const id = await wonBy(EMAILS.bidder4);
    await start(id);
    const offer = (await attempts(id))[1];
    const intruder = await tokenFor(h, EMAILS.bidder3);
    const act = (path: string, token: string) =>
      request(h.app)
        .post(path)
        .set(...auth(token));

    expect((await act(`/api/offers/${offer.id}/accept`, intruder)).status).toBe(403);
    expect((await act(`/api/offers/${offer.id}/decline`, intruder)).status).toBe(403);
    expect((await act('/api/offers/999999/accept', intruder)).status).toBe(404);
    const seller = await tokenFor(h, EMAILS.seller1);
    expect((await act(`/api/offers/${offer.id}/accept`, seller)).status).toBe(403);
  });
});
