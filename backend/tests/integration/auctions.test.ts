import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, resetState, type Harness } from './support/harness';
import { EMAILS, auth, createLiveAuction, tokenFor } from './support/helpers';

const base = {
  title: 'CRUD check',
  description: 'Created by the integration tests',
  category: 'Art',
  startingPrice: 1_000,
};

/** EV-P2-25: auction CRUD and scheduling through the REST API. */
describe('auction CRUD and scheduling (EV-P2-25)', () => {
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

  const create = async (email: string = EMAILS.seller1, body: object = base) =>
    request(h.app)
      .post('/api/auctions')
      .set(...auth(await tokenFor(h, email)))
      .send(body);

  it('a seller creates a DRAFT auction; bidders and anonymous callers cannot', async () => {
    const res = await create();
    expect(res.status).toBe(201);
    expect(res.body.auction).toMatchObject({ status: 'DRAFT', startingPrice: 1_000 });

    expect((await create(EMAILS.bidder1)).status).toBe(403);
    expect((await request(h.app).post('/api/auctions').send(base)).status).toBe(401);
  });

  it('rejects invalid create bodies and a reserve below the starting price', async () => {
    expect((await create(EMAILS.seller1, { title: 'x' })).status).toBe(400);
    expect((await create(EMAILS.seller1, { ...base, startingPrice: -5 })).status).toBe(400);
    expect((await create(EMAILS.seller1, { ...base, startingPrice: 1.5 })).status).toBe(400);
    const res = await create(EMAILS.seller1, { ...base, reservePrice: 500 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_RESERVE');
  });

  it('edits are allowed in DRAFT and SCHEDULED, hidden from other sellers, rejected once LIVE', async () => {
    const id = (await create()).body.auction.id as number;
    const seller = await tokenFor(h, EMAILS.seller1);
    const other = await tokenFor(h, EMAILS.seller2);

    const edited = await request(h.app)
      .patch(`/api/auctions/${id}`)
      .set(...auth(seller))
      .send({ startingPrice: 2_000, reservePrice: 9_000, durationSec: 90 });
    expect(edited.status).toBe(200);
    expect(edited.body.auction).toMatchObject({ startingPrice: 2_000, durationSec: 90 });

    const hijack = await request(h.app)
      .patch(`/api/auctions/${id}`)
      .set(...auth(other))
      .send({ title: 'hijack' });
    expect(hijack.status).toBe(404);

    const future = new Date(Date.now() + 300_000).toISOString();
    const scheduled = await request(h.app)
      .post(`/api/auctions/${id}/schedule`)
      .set(...auth(seller))
      .send({ startsAt: future });
    expect(scheduled.status).toBe(200);
    expect(scheduled.body.auction.status).toBe('SCHEDULED');

    const retimed = await request(h.app)
      .patch(`/api/auctions/${id}`)
      .set(...auth(seller))
      .send({ durationSec: 120 });
    expect(retimed.status).toBe(200);
    const startsAt = new Date(retimed.body.auction.startsAt).getTime();
    expect(new Date(retimed.body.auction.endsAt).getTime() - startsAt).toBe(120_000);

    const liveId = await createLiveAuction(h);
    const liveEdit = await request(h.app)
      .patch(`/api/auctions/${liveId}`)
      .set(...auth(seller))
      .send({ startingPrice: 1 });
    expect(liveEdit.status).toBe(409);
    expect(liveEdit.body.error.code).toBe('AUCTION_NOT_EDITABLE');
  });

  it('scheduling rejects past and invalid times, and only a DRAFT can be scheduled', async () => {
    const id = (await create()).body.auction.id as number;
    const seller = await tokenFor(h, EMAILS.seller1);
    const schedule = (body: object) =>
      request(h.app)
        .post(`/api/auctions/${id}/schedule`)
        .set(...auth(seller))
        .send(body);

    const past = await schedule({ startsAt: new Date(Date.now() - 60_000).toISOString() });
    expect(past.status).toBe(400);
    expect(past.body.error.code).toBe('STARTS_AT_IN_PAST');
    expect((await schedule({ durationSec: 0 })).status).toBe(400);
    expect((await schedule({ durationSec: -5 })).status).toBe(400);
    expect((await schedule({ startsAt: 'tomorrow' })).status).toBe(400);

    const still = await request(h.app)
      .get(`/api/auctions/${id}`)
      .set(...auth(seller));
    expect(still.body.auction.status).toBe('DRAFT');

    // No start time: starts "now" (plus a short lead time) with the requested duration.
    const ok = await schedule({ durationSec: 45 });
    expect(ok.status).toBe(200);
    expect(
      new Date(ok.body.auction.endsAt).getTime() - new Date(ok.body.auction.startsAt).getTime(),
    ).toBe(45_000);
    expect((await schedule({})).status).toBe(409);
  });

  it('cancel works for DRAFT / SCHEDULED only', async () => {
    const seller = await tokenFor(h, EMAILS.seller1);
    const id = (await create()).body.auction.id as number;
    const cancelled = await request(h.app)
      .post(`/api/auctions/${id}/cancel`)
      .set(...auth(seller));
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.auction.status).toBe('CANCELLED');

    const liveId = await createLiveAuction(h);
    const res = await request(h.app)
      .post(`/api/auctions/${liveId}/cancel`)
      .set(...auth(seller));
    expect(res.status).toBe(409);
  });
});
