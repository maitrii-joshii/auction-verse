import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { signToken } from '../../src/auth/jwt';
import { createHarness, resetState, type Harness } from './support/harness';
import { EMAILS, auth, tokenFor, userId } from './support/helpers';
import { JWT_SECRET, SEED_PASSWORD } from './support/env';

/** EV-P0-08 – EV-P0-11 at HTTP level: login, JWT checks, role guards, suspended user. */
describe('auth and role guards (EV-P0-08 – EV-P0-11)', () => {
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

  it('EV-P0-08: login returns a JWT and /api/me returns the user', async () => {
    const res = await request(h.app)
      .post('/api/auth/login')
      .send({ email: EMAILS.bidder1, password: SEED_PASSWORD });
    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe('string');
    expect(res.body.user).toMatchObject({ email: EMAILS.bidder1, role: 'BIDDER' });

    const me = await request(h.app)
      .get('/api/me')
      .set(...auth(res.body.token));
    expect(me.status).toBe(200);
    expect(me.body.user).toMatchObject({ email: EMAILS.bidder1, role: 'BIDDER', status: 'ACTIVE' });
  });

  it('EV-P0-08: wrong password and unknown email return the same 401 body', async () => {
    const wrong = await request(h.app)
      .post('/api/auth/login')
      .send({ email: EMAILS.bidder1, password: 'not-the-password' });
    const unknown = await request(h.app)
      .post('/api/auth/login')
      .send({ email: 'nobody@auctionverse.test', password: SEED_PASSWORD });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body).toEqual(unknown.body);
  });

  it('EV-P0-08: a malformed login body gets 400', async () => {
    const res = await request(h.app).post('/api/auth/login').send({ email: 'not-an-email' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('EV-P0-09: missing, tampered, wrong-secret and expired tokens get 401', async () => {
    expect((await request(h.app).get('/api/me')).status).toBe(401);

    const token = await tokenFor(h, EMAILS.bidder1);
    const tampered = `${token.slice(0, -4)}AAAA`;
    expect(
      (
        await request(h.app)
          .get('/api/me')
          .set(...auth(tampered))
      ).status,
    ).toBe(401);

    const id = await userId(h, EMAILS.bidder1);
    const wrongSecret = signToken(
      { userId: id, role: 'BIDDER' },
      { secret: 'another-secret-0123456789abcdef', expiresInSec: 600 },
    );
    expect(
      (
        await request(h.app)
          .get('/api/me')
          .set(...auth(wrongSecret))
      ).status,
    ).toBe(401);

    const expired = signToken(
      { userId: id, role: 'BIDDER' },
      { secret: JWT_SECRET, expiresInSec: -10 },
    );
    const res = await request(h.app)
      .get('/api/me')
      .set(...auth(expired));
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('TOKEN_EXPIRED');
  });

  it('EV-P0-10: each route enforces its role', async () => {
    const bidder = await tokenFor(h, EMAILS.bidder1);
    const seller = await tokenFor(h, EMAILS.seller1);
    const admin = await tokenFor(h, EMAILS.admin);
    const newAuction = {
      title: 'Role check',
      description: 'd',
      category: 'Art',
      startingPrice: 1_000,
    };

    expect(
      (
        await request(h.app)
          .post('/api/auctions')
          .set(...auth(bidder))
          .send(newAuction)
      ).status,
    ).toBe(403);
    expect((await request(h.app).post('/api/auctions').send(newAuction)).status).toBe(401);
    expect(
      (
        await request(h.app)
          .post('/api/auctions')
          .set(...auth(seller))
          .send(newAuction)
      ).status,
    ).toBe(201);

    expect(
      (
        await request(h.app)
          .get('/api/admin/fraud-alerts')
          .set(...auth(bidder))
      ).status,
    ).toBe(403);
    expect(
      (
        await request(h.app)
          .get('/api/admin/fraud-alerts')
          .set(...auth(seller))
      ).status,
    ).toBe(403);
    expect(
      (
        await request(h.app)
          .get('/api/admin/fraud-alerts')
          .set(...auth(admin))
      ).status,
    ).toBe(200);

    expect(
      (
        await request(h.app)
          .get('/api/wallet')
          .set(...auth(seller))
      ).status,
    ).toBe(403);
    expect(
      (
        await request(h.app)
          .get('/api/wallet')
          .set(...auth(bidder))
      ).status,
    ).toBe(200);
    expect(
      (
        await request(h.app)
          .get('/api/seller/auctions')
          .set(...auth(bidder))
      ).status,
    ).toBe(403);
  });

  it('EV-P0-11: a suspended user cannot log in, and an old token stops working', async () => {
    const token = await tokenFor(h, EMAILS.bidder2);
    const id = await userId(h, EMAILS.bidder2);
    await h.prisma.user.update({ where: { id }, data: { status: 'SUSPENDED' } });

    const login = await request(h.app)
      .post('/api/auth/login')
      .send({ email: EMAILS.bidder2, password: SEED_PASSWORD });
    expect(login.status).toBe(403);
    expect(login.body.error.code).toBe('ACCOUNT_SUSPENDED');

    const me = await request(h.app)
      .get('/api/me')
      .set(...auth(token));
    expect(me.status).toBe(403);
    expect(me.body.error.code).toBe('ACCOUNT_SUSPENDED');

    await h.prisma.user.update({ where: { id }, data: { status: 'ACTIVE' } });
    expect(
      (
        await request(h.app)
          .get('/api/me')
          .set(...auth(token))
      ).status,
    ).toBe(200);
  });

  it('health and time endpoints answer without a token', async () => {
    const health = await request(h.app).get('/api/health');
    expect(health.status).toBe(200);
    expect(health.body.instanceId).toBe('it');
    const time = await request(h.app).get('/api/time');
    expect(time.status).toBe(200);
  });
});
