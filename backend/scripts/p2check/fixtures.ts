import { api, login, sleep, type Session } from './lib';

export interface Actors {
  seller: Session;
  seller2: Session;
  bidders: Session[];
  admin: Session;
}

export async function loadActors(): Promise<Actors> {
  const [seller, seller2, admin, ...bidders] = await Promise.all([
    login('seller1@auctionverse.test'),
    login('seller2@auctionverse.test'),
    login('admin@auctionverse.test'),
    login('bidder1@auctionverse.test'),
    login('bidder2@auctionverse.test'),
    login('bidder3@auctionverse.test'),
  ]);
  return { seller, seller2, admin, bidders };
}

export interface AuctionOpts {
  startingPrice?: number;
  reservePrice?: number | null;
  durationSec?: number;
  /** Seconds from now; omitted = start immediately. */
  startInSec?: number;
}

/** Creates and schedules an auction; resolves once it is LIVE (or immediately if startInSec given). */
export async function createLive(seller: Session, opts: AuctionOpts = {}): Promise<number> {
  const created = await api('POST', '/auctions', seller.token, {
    title: `Check auction ${Date.now()}`,
    description: 'Created by the P2 check script',
    category: 'Watches',
    startingPrice: opts.startingPrice ?? 5_000,
    reservePrice: opts.reservePrice ?? null,
    durationSec: opts.durationSec ?? 60,
  });
  if (created.status !== 201) throw new Error(`create failed: ${created.status}`);
  const id = created.body.auction.id as number;
  const startsAt = opts.startInSec
    ? new Date(Date.now() + opts.startInSec * 1000).toISOString()
    : undefined;
  const sched = await api('POST', `/auctions/${id}/schedule`, seller.token, { startsAt });
  if (sched.status !== 200)
    throw new Error(`schedule failed: ${sched.status} ${JSON.stringify(sched.body)}`);
  if (opts.startInSec === undefined) await waitStatus(seller, id, 'LIVE');
  return id;
}

export async function waitStatus(
  who: Session,
  id: number,
  status: string,
  ms = 30_000,
): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const r = await api('GET', `/auctions/${id}`, who.token);
    if (r.status === 200 && r.body.auction.status === status) return;
    await sleep(250);
  }
  throw new Error(`auction ${id} did not reach ${status}`);
}

export async function snapshot(who: Session, id: number) {
  const r = await api('GET', `/auctions/${id}`, who.token);
  return r.body as { auction: any; bids: any[] };
}

export async function audit(who: Session, id: number) {
  const r = await api('GET', `/auctions/${id}/audit`, who.token);
  if (r.status !== 200) throw new Error(`audit failed: ${r.status}`);
  return r.body as { auction: any; bids: any[]; maxBids: any[]; receipts: any[] };
}
