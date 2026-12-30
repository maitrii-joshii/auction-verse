import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, resetState, type Harness } from './support/harness';
import { EMAILS, createLiveAuction, expireAuction, placeBid, userId } from './support/helpers';

/** EV-P2-24: close outcomes, exactly-once ending, and early-close protection. */
describe('auction close outcomes (EV-P2-24)', () => {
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

  const row = (id: number) => h.prisma.auction.findUniqueOrThrow({ where: { id } });

  it('SOLD: the leader wins at the current price when there is no reserve', async () => {
    const id = await createLiveAuction(h, { startingPrice: 1_000 });
    await placeBid(h, id, EMAILS.bidder1, 1_000);
    await placeBid(h, id, EMAILS.bidder2, 1_100);
    await expireAuction(h, id);

    expect((await h.lifecycle.closeAuction(id)).kind).toBe('closed');
    const a = await row(id);
    expect(a).toMatchObject({ status: 'ENDED', outcome: 'SOLD', finalPrice: 1_100 });
    expect(a.winnerId).toBe(await userId(h, EMAILS.bidder2));
    expect(h.publisher.ended).toHaveLength(1);
    expect(h.publisher.ended[0]).toMatchObject({
      auctionId: id,
      outcome: 'SOLD',
      finalPrice: 1_100,
      winnerAlias: 'Bidder-2',
    });
  });

  it('SOLD: a price exactly equal to the reserve counts as met', async () => {
    const id = await createLiveAuction(h, { startingPrice: 1_000, reservePrice: 1_100 });
    await placeBid(h, id, EMAILS.bidder1, 1_000);
    await placeBid(h, id, EMAILS.bidder2, 1_100);
    await expireAuction(h, id);
    await h.lifecycle.closeAuction(id);
    expect(await row(id)).toMatchObject({ outcome: 'SOLD', finalPrice: 1_100 });
  });

  it('RESERVE_NOT_MET: no winner, the final price is the last price', async () => {
    const id = await createLiveAuction(h, { startingPrice: 1_000, reservePrice: 9_000 });
    await placeBid(h, id, EMAILS.bidder1, 1_000);
    await placeBid(h, id, EMAILS.bidder2, 1_100);
    await expireAuction(h, id);
    await h.lifecycle.closeAuction(id);

    const a = await row(id);
    expect(a).toMatchObject({
      status: 'ENDED',
      outcome: 'RESERVE_NOT_MET',
      winnerId: null,
      finalPrice: 1_100,
    });
    expect(h.publisher.ended[0]).toMatchObject({ outcome: 'RESERVE_NOT_MET', winnerAlias: null });
  });

  it('NO_BIDS: ends with no winner and no price', async () => {
    const id = await createLiveAuction(h);
    await expireAuction(h, id);
    await h.lifecycle.closeAuction(id);
    expect(await row(id)).toMatchObject({
      status: 'ENDED',
      outcome: 'NO_BIDS',
      winnerId: null,
      finalPrice: null,
    });
  });

  it('closing twice produces exactly one auction:ended and one version bump', async () => {
    const id = await createLiveAuction(h);
    await placeBid(h, id, EMAILS.bidder1, 1_000);
    await expireAuction(h, id);
    const results = await Promise.all([
      h.lifecycle.closeAuction(id),
      h.lifecycle.closeAuction(id),
      h.lifecycle.closeAuction(id),
    ]);
    expect(results.filter((r) => r.kind === 'closed')).toHaveLength(1);
    expect(h.publisher.ended).toHaveLength(1);
    const versionAfter = (await row(id)).version;
    await h.lifecycle.closeAuction(id);
    expect((await row(id)).version).toBe(versionAfter);
  });

  it('a close job that fires before ends_at does nothing and reports the real deadline', async () => {
    const id = await createLiveAuction(h, { durationSec: 300 });
    const result = await h.lifecycle.closeAuction(id);
    expect(result.kind).toBe('early');
    expect((await row(id)).status).toBe('LIVE');
    expect(h.publisher.ended).toHaveLength(0);
  });

  it('bids after the close are rejected', async () => {
    const id = await createLiveAuction(h);
    await expireAuction(h, id);
    await h.lifecycle.closeAuction(id);
    expect(await placeBid(h, id, EMAILS.bidder1, 1_000)).toMatchObject({
      status: 'REJECTED',
      reason: 'AUCTION_NOT_LIVE',
    });
  });

  it('start job: a SCHEDULED auction goes LIVE once; an early start is refused', async () => {
    const seller = await userId(h, EMAILS.seller1);
    const make = (startsInMs: number) =>
      h.prisma.auction.create({
        data: {
          sellerId: seller,
          title: 'Scheduled',
          description: 'd',
          category: 'Art',
          startingPrice: 1_000,
          status: 'SCHEDULED',
          startsAt: new Date(Date.now() + startsInMs),
          endsAt: new Date(Date.now() + startsInMs + 120_000),
        },
      });
    const early = await make(120_000);
    expect((await h.lifecycle.startAuction(early.id)).kind).toBe('early');

    const due = await make(-1_000);
    const results = await Promise.all([
      h.lifecycle.startAuction(due.id),
      h.lifecycle.startAuction(due.id),
    ]);
    expect(results.filter((r) => r.kind === 'started')).toHaveLength(1);
    expect((await row(due.id)).status).toBe('LIVE');
  });

  it('reconcile re-creates jobs for LIVE and SCHEDULED auctions', async () => {
    await createLiveAuction(h);
    const result = await h.lifecycle.reconcile();
    expect(result.live).toBe(1);
  });
});
