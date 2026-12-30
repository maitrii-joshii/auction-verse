import { api, assert, collect, connect, emit, eq, newId, Reporter, sleep } from './lib';
import { createLive, snapshot, type Actors } from './fixtures';

/** Rate limit, own-auction rule, reserve secrecy, WebSocket spread (EV-P2-13, 19, 20, 27). */
export async function runSecurity(r: Reporter, a: Actors): Promise<void> {
  const [b1, b2] = a.bidders;

  await r.run('EV-P2-13', 'rate limit: extra bids rejected, every bid acked once', async () => {
    const id = await createLive(a.seller);
    const s = await connect(b2.token);
    const acks = await Promise.all(
      Array.from({ length: 60 }, () =>
        emit(s, 'bid:place', { auctionId: id, amount: 5_000, clientBidId: newId() }),
      ),
    );
    assert(acks.length === 60, 'one ack per request');
    const limited = acks.filter((x) => x.reason === 'RATE_LIMITED').length;
    assert(limited > 0, 'some rate limited');
    assert(
      acks.some((x) => x.status === 'ACCEPTED'),
      'early ones processed',
    );
    s.close();
    return `${limited} rate limited`;
  });

  await r.run('EV-P2-27', 'seller cannot bid on own auction', async () => {
    const id = await createLive(a.seller);
    const s = await connect(a.seller.token);
    const m = await emit(s, 'bid:place', { auctionId: id, amount: 5_000, clientBidId: newId() });
    const x = await emit(s, 'maxbid:set', {
      auctionId: id,
      maxAmount: 9_000,
      clientBidId: newId(),
    });
    eq([m.reason, x.reason], ['OWN_AUCTION', 'OWN_AUCTION'], 'OWN_AUCTION');
    s.close();
  });

  await r.run('EV-P2-19', 'reserve amount never sent to bidders', async () => {
    const id = await createLive(a.seller, { reservePrice: 777_700 });
    const s = await connect(b1.token);
    const snaps = collect<any>(s, 'auction:snapshot');
    const updates = collect<any>(s, 'auction:update');
    await emit(s, 'room:join', { auctionId: id });
    const sb = await connect(b2.token);
    await emit(sb, 'bid:place', { auctionId: id, amount: 5_000, clientBidId: newId() });
    await sleep(500);
    const rest = [
      await snapshot(b1, id),
      (await api('GET', `/auctions/${id}/bids`, b1.token)).body,
      (await api('GET', '/auctions?status=live', b1.token)).body,
    ];
    const all = JSON.stringify([snaps, updates, rest]);
    assert(!all.includes('777700') && !/reserve_?price/i.test(all), 'no reserve in any payload');
    eq(snaps[0].auction.reserveMet, false, 'reserveMet present');
    const own = (await api('GET', '/seller/auctions', a.seller.token)).body.auctions.find(
      (x: any) => x.id === id,
    );
    eq(own.reservePrice, 777_700, "seller's own view");
    s.close();
    sb.close();
  });

  await r.run('EV-P2-20', '10 clients over WebSocket, spread across both instances', async () => {
    const socks = await Promise.all(Array.from({ length: 10 }, () => connect(b1.token)));
    const seen = new Set<string>();
    for (const s of socks) {
      eq(s.io.engine.transport.name, 'websocket', 'transport');
      seen.add((await emit(s, 'time:ping', { t0: Date.now() })).instanceId);
    }
    assert(seen.has('api-1') && seen.has('api-2'), `both instances used, saw ${[...seen]}`);
    socks.forEach((s) => s.close());
  });
}
