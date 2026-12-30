import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, resetState, type Harness } from './support/harness';
import { EMAILS, createLiveAuction, nextClientBidId, placeBid } from './support/helpers';

/** P6.2 at engine level: with PAYMENTS_ENABLED a bidder without a saved card cannot bid. */
describe('card required before bidding (P6.2)', () => {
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

  it('rejects a bidder without a card (CARD_REQUIRED) and accepts one with a card', async () => {
    const id = await createLiveAuction(h);
    await h.prisma.user.update({
      where: { email: EMAILS.bidder3 },
      data: { paymentMethodId: null },
    });
    const noCard = await placeBid(
      h,
      id,
      EMAILS.bidder3,
      1_000,
      'MANUAL',
      nextClientBidId(),
      h.bidServiceWithPayments,
    );
    expect(noCard).toMatchObject({ status: 'REJECTED', reason: 'CARD_REQUIRED' });

    const withCard = await placeBid(
      h,
      id,
      EMAILS.bidder1,
      1_000,
      'MANUAL',
      nextClientBidId(),
      h.bidServiceWithPayments,
    );
    expect(withCard.status).toBe('ACCEPTED');
  });

  it('with payments disabled the same bidder can bid', async () => {
    const id = await createLiveAuction(h);
    await h.prisma.user.update({
      where: { email: EMAILS.bidder3 },
      data: { paymentMethodId: null },
    });
    expect((await placeBid(h, id, EMAILS.bidder3, 1_000)).status).toBe('ACCEPTED');
  });
});
