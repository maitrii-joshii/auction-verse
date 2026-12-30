import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { createHarness, resetState, type Harness } from './support/harness';
import { EMAILS, auth, tokenFor } from './support/helpers';

/** A tiny but valid PNG header: the upload check looks at the leading bytes. */
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0]);

/** EV-P5-22: the listing draft endpoint without a Groq key (fallback path) and its upload checks. */
describe('listing draft fallback (EV-P5-22)', () => {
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

  it('without a key, a text hint produces a fallback draft with comparables and a median price', async () => {
    expect(h.config.ai.groqApiKey).toBeUndefined();
    const token = await tokenFor(h, EMAILS.seller1);
    const res = await request(h.app)
      .post('/api/listings/draft')
      .set(...auth(token))
      .field('hint', 'Vintage Omega automatic wristwatch with leather strap');

    expect(res.status).toBe(200);
    expect(res.body.draft).toMatchObject({ category: 'Watches' });
    expect(res.body.draft.title).toContain('Vintage Omega');
    expect(res.body.suggestions.source).toBe('FALLBACK');
    const comparables = res.body.suggestions.comparables as {
      soldPrice: number;
      category: string;
    }[];
    expect(comparables.length).toBeGreaterThan(0);
    expect(comparables.length).toBeLessThanOrEqual(h.config.ai.comparablesK);
    expect(comparables.every((c) => c.category === 'Watches')).toBe(true);

    const prices = comparables.map((c) => c.soldPrice).sort((a, b) => a - b);
    const mid = Math.floor(prices.length / 2);
    const median =
      prices.length % 2 === 1 ? prices[mid] : Math.floor((prices[mid - 1] + prices[mid]) / 2);
    expect(res.body.suggestions.startingPrice).toBe(median);
    expect(res.body.imageUrls).toEqual([]);
  });

  it('a photo is stored under a random name and the draft still falls back', async () => {
    const token = await tokenFor(h, EMAILS.seller2);
    const res = await request(h.app)
      .post('/api/listings/draft')
      .set(...auth(token))
      .attach('photos', PNG, { filename: 'my-secret-name.png', contentType: 'image/png' })
      .field('hint', 'oil painting on canvas');

    expect(res.status).toBe(200);
    expect(res.body.suggestions.source).toBe('FALLBACK');
    expect(res.body.draft.category).toBe('Art');
    expect(res.body.imageUrls).toHaveLength(1);
    const url = res.body.imageUrls[0] as string;
    expect(url).toMatch(/^\/uploads\/[0-9a-f-]{36}\.png$/);
    expect(url).not.toContain('my-secret-name');
    expect(fs.existsSync(`${h.uploadDir}/${url.replace('/uploads/', '')}`)).toBe(true);
  });

  it('rejects empty requests, non-image files, too many photos and non-sellers', async () => {
    const seller = await tokenFor(h, EMAILS.seller1);

    const empty = await request(h.app)
      .post('/api/listings/draft')
      .set(...auth(seller));
    expect(empty.status).toBe(400);
    expect(empty.body.error.code).toBe('EMPTY_REQUEST');

    const text = await request(h.app)
      .post('/api/listings/draft')
      .set(...auth(seller))
      .attach('photos', Buffer.from('hello'), { filename: 'a.txt', contentType: 'text/plain' });
    expect(text.status).toBe(415);

    const fake = await request(h.app)
      .post('/api/listings/draft')
      .set(...auth(seller))
      .attach('photos', Buffer.from('not really a png at all'), {
        filename: 'a.png',
        contentType: 'image/png',
      });
    expect(fake.status).toBeGreaterThanOrEqual(400);
    expect(fake.status).toBeLessThan(500);

    let many = request(h.app)
      .post('/api/listings/draft')
      .set(...auth(seller));
    for (let i = 0; i < 5; i++) {
      many = many.attach('photos', PNG, { filename: `p${i}.png`, contentType: 'image/png' });
    }
    expect((await many).status).toBe(400);

    const bidder = await tokenFor(h, EMAILS.bidder1);
    const denied = await request(h.app)
      .post('/api/listings/draft')
      .set(...auth(bidder))
      .field('hint', 'watch');
    expect(denied.status).toBe(403);
    const anonymous = await request(h.app).post('/api/listings/draft').field('hint', 'watch');
    expect(anonymous.status).toBe(401);
  });

  it('a new listing can be created from the draft values', async () => {
    const token = await tokenFor(h, EMAILS.seller1);
    const draft = await request(h.app)
      .post('/api/listings/draft')
      .set(...auth(token))
      .field('hint', 'acoustic guitar with case');
    expect(draft.status).toBe(200);
    const created = await request(h.app)
      .post('/api/auctions')
      .set(...auth(token))
      .send({
        title: draft.body.draft.title,
        description: draft.body.draft.description,
        category: draft.body.draft.category,
        startingPrice: draft.body.suggestions.startingPrice ?? 5_000,
        reservePrice: null,
      });
    expect(created.status).toBe(201);
  });
});
