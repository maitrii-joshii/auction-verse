import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, resetState, type Harness } from './support/harness';
import { EMAILS, createLiveAuction, expireAuction, placeBid, userId } from './support/helpers';

/** EV-P2-21: bid acceptance and rejection reasons. */
describe('bid acceptance and rejection reasons (EV-P2-21)', () => {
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
  const bidCount = (id: number) => h.prisma.bid.count({ where: { auctionId: id } });

  it('accepts a valid first bid at the starting price and then a higher manual bid', async () => {
    const id = await createLiveAuction(h, { startingPrice: 1_000 });
    const first = await placeBid(h, id, EMAILS.bidder1, 1_000);
    expect(first).toMatchObject({ status: 'ACCEPTED', seq: 1, instanceId: 'it' });
    const second = await placeBid(h, id, EMAILS.bidder2, 1_100);
    expect(second).toMatchObject({ status: 'ACCEPTED', seq: 2 });

    const a = await row(id);
    expect(a).toMatchObject({ currentPrice: 1_100, bidSeq: 2 });
    expect(a.leaderId).toBe(await userId(h, EMAILS.bidder2));
    expect(h.publisher.updates.at(-1)).toMatchObject({
      auctionId: id,
      price: 1_100,
      version: a.version,
    });
  });

  it('rejects with the right reason: below minimum, leading, own auction', async () => {
    const id = await createLiveAuction(h, { startingPrice: 1_000 });
    expect(await placeBid(h, id, EMAILS.bidder1, 500)).toMatchObject({
      status: 'REJECTED',
      reason: 'BELOW_MINIMUM',
    });
    await placeBid(h, id, EMAILS.bidder1, 1_000);
    expect(await placeBid(h, id, EMAILS.bidder2, 1_050)).toMatchObject({
      status: 'REJECTED',
      reason: 'BELOW_MINIMUM',
    });
    expect(await placeBid(h, id, EMAILS.bidder1, 1_500)).toMatchObject({
      status: 'REJECTED',
      reason: 'ALREADY_LEADING',
    });
    expect(await placeBid(h, id, EMAILS.seller1, 1_100)).toMatchObject({
      status: 'REJECTED',
      reason: 'OWN_AUCTION',
    });
    expect(await placeBid(h, id, EMAILS.seller1, 1_100, 'MAX')).toMatchObject({
      status: 'REJECTED',
      reason: 'OWN_AUCTION',
    });
    expect(await bidCount(id)).toBe(1);
  });

  it('rejects bids on auctions that are not live, ended, or unknown', async () => {
    const draft = await h.prisma.auction.create({
      data: {
        sellerId: await userId(h, EMAILS.seller1),
        title: 'Draft',
        description: 'd',
        category: 'Art',
        startingPrice: 1_000,
      },
    });
    expect(await placeBid(h, draft.id, EMAILS.bidder1, 1_000)).toMatchObject({
      status: 'REJECTED',
      reason: 'AUCTION_NOT_LIVE',
    });

    const id = await createLiveAuction(h);
    await expireAuction(h, id);
    expect(await placeBid(h, id, EMAILS.bidder1, 1_000)).toMatchObject({
      status: 'REJECTED',
      reason: 'AUCTION_ENDED',
    });
    expect(await placeBid(h, 999_999, EMAILS.bidder1, 1_000)).toMatchObject({
      status: 'REJECTED',
      reason: 'AUCTION_NOT_FOUND',
    });
    expect(await bidCount(id)).toBe(0);
  });

  it('rejects a suspended bidder', async () => {
    const id = await createLiveAuction(h);
    await h.prisma.user.update({
      where: { email: EMAILS.bidder3 },
      data: { status: 'SUSPENDED' },
    });
    expect(await placeBid(h, id, EMAILS.bidder3, 1_000)).toMatchObject({
      status: 'REJECTED',
      reason: 'USER_SUSPENDED',
    });
    expect(await bidCount(id)).toBe(0);
  });

  it('max bids: the higher ceiling wins one increment above the other; equal raises are rejected', async () => {
    const id = await createLiveAuction(h, { startingPrice: 1_000 });
    expect((await placeBid(h, id, EMAILS.bidder1, 5_000, 'MAX')).status).toBe('ACCEPTED');
    expect((await placeBid(h, id, EMAILS.bidder2, 1_100)).status).toBe('ACCEPTED');
    const a = await row(id);
    expect(a.leaderId).toBe(await userId(h, EMAILS.bidder1));
    expect(a.currentPrice).toBe(1_200);

    expect(await placeBid(h, id, EMAILS.bidder1, 5_000, 'MAX')).toMatchObject({
      status: 'REJECTED',
      reason: 'MAX_BID_NOT_RAISED',
    });
    expect((await placeBid(h, id, EMAILS.bidder1, 6_000, 'MAX')).status).toBe('ACCEPTED');
  });

  it('a bid in the final 30 s extends the auction; updates never carry the reserve', async () => {
    const id = await createLiveAuction(h, { durationSec: 20, reservePrice: 5_000 });
    const before = await row(id);
    expect((await placeBid(h, id, EMAILS.bidder1, 1_000)).status).toBe('ACCEPTED');
    const after = await row(id);
    expect(after.extensionCount).toBe(1);
    expect(after.endsAt!.getTime()).toBeGreaterThan(before.endsAt!.getTime());
    expect(JSON.stringify(h.publisher.updates)).not.toContain('reservePrice');
  });
});
