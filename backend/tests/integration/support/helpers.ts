import request from 'supertest';
import type { BidRequest, BidService } from '../../../src/engine/bidService';
import type { BidAck } from '../../../src/engine/types';
import type { Harness } from './harness';
import { SEED_PASSWORD } from './env';

export const EMAILS = {
  seller1: 'seller1@auctionverse.test',
  seller2: 'seller2@auctionverse.test',
  bidder1: 'bidder1@auctionverse.test',
  bidder2: 'bidder2@auctionverse.test',
  bidder3: 'bidder3@auctionverse.test',
  /** Has the always-declining test card. */
  bidder4: 'bidder4@auctionverse.test',
  admin: 'admin@auctionverse.test',
} as const;

export const botEmail = (n: number): string => `bot${String(n).padStart(3, '0')}@auctionverse.test`;

export const auth = (token: string): [string, string] => ['Authorization', `Bearer ${token}`];

/** Logs in through the real endpoint; tokens are cached per harness. */
export async function tokenFor(h: Harness, email: string): Promise<string> {
  const cached = h.tokens.get(email);
  if (cached) return cached;
  const res = await request(h.app).post('/api/auth/login').send({ email, password: SEED_PASSWORD });
  if (res.status !== 200) throw new Error(`login failed for ${email}: ${res.status}`);
  h.tokens.set(email, res.body.token as string);
  return res.body.token as string;
}

export async function userId(h: Harness, email: string): Promise<number> {
  const u = await h.prisma.user.findUniqueOrThrow({ where: { email }, select: { id: true } });
  return u.id;
}

export interface LiveOptions {
  seller?: string;
  startingPrice?: number;
  reservePrice?: number | null;
  durationSec?: number;
}

/**
 * Creates and schedules an auction through the REST API, then moves it to LIVE directly in the
 * database (the schedule endpoint rejects a past `startsAt`, so waiting for the start job would make
 * every test slow). Returns the auction id.
 */
export async function createLiveAuction(h: Harness, opts: LiveOptions = {}): Promise<number> {
  const durationSec = Math.floor(opts.durationSec ?? 300);
  const token = await tokenFor(h, opts.seller ?? EMAILS.seller1);
  const created = await request(h.app)
    .post('/api/auctions')
    .set(...auth(token))
    .send({
      title: 'Integration test item',
      description: 'Created by the integration tests',
      category: 'Watches',
      startingPrice: opts.startingPrice ?? 1_000,
      reservePrice: opts.reservePrice === undefined ? null : opts.reservePrice,
      durationSec,
    });
  if (created.status !== 201) throw new Error(`create failed: ${created.status}`);
  const id = Number(created.body.auction.id);
  const scheduled = await request(h.app)
    .post(`/api/auctions/${id}/schedule`)
    .set(...auth(token))
    .send({ startsAt: new Date(Date.now() + 60_000).toISOString() });
  if (scheduled.status !== 200) throw new Error(`schedule failed: ${scheduled.status}`);
  await h.prisma.$executeRawUnsafe(
    `UPDATE auctions SET status = 'LIVE', starts_at = now() - interval '5 seconds',
       ends_at = now() + interval '${durationSec} seconds',
       original_ends_at = now() + interval '${durationSec} seconds',
       version = version + 1 WHERE id = ${id}`,
  );
  return id;
}

/** Makes a LIVE auction's deadline pass (the database clock decides, EC-P2-03). */
export async function expireAuction(h: Harness, auctionId: number): Promise<void> {
  await h.prisma.$executeRawUnsafe(
    `UPDATE auctions SET ends_at = now() - interval '1 second' WHERE id = ${Number(auctionId)}`,
  );
}

let counter = 0;
export const nextClientBidId = (): string =>
  `it-${Date.now().toString(36)}-${(counter++).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** Places a manual bid or max bid through the same engine the Socket.IO handlers use. */
export async function placeBid(
  h: Harness,
  auctionId: number,
  email: string,
  amount: number,
  kind: BidRequest['kind'] = 'MANUAL',
  clientBidId: string = nextClientBidId(),
  service: BidService = h.bidService,
): Promise<BidAck> {
  return service.submit({ auctionId, bidderId: await userId(h, email), kind, amount, clientBidId });
}
