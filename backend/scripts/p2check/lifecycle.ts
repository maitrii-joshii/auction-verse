import {
  api,
  assert,
  collect,
  connect,
  emit,
  eq,
  newId,
  Reporter,
  sleep,
  sql,
  waitFor,
} from './lib';
import { audit, createLive, snapshot, waitStatus, type Actors } from './fixtures';

/** Anti-snipe, close, outcomes, concurrent auctions, version gap (M2, EV-P2-04..06, 11, 17, 24, 26). */
export async function runLifecycle(r: Reporter, a: Actors): Promise<void> {
  const [b1, b2, b3] = a.bidders;

  await r.run('M2-snipe', 'bid in the final 30 s extends ends_at; stops at the cap', async () => {
    const id = await createLive(a.seller, { durationSec: 20 }); // inside the 30 s window from the start
    const s = await connect(b1.token);
    const s2 = await connect(b2.token);
    await emit(s, 'room:join', { auctionId: id });
    let price = 5_000;
    let last: any;
    // Alternate bidders so the manual-bid leader rule never blocks us; 12 bids > cap of 10.
    for (let i = 0; i < 12; i++) {
      const sock = i % 2 === 0 ? s : s2;
      last = await emit(sock, 'bid:place', { auctionId: id, amount: price, clientBidId: newId() });
      assert(last.status === 'ACCEPTED', `bid ${i} accepted: ${JSON.stringify(last)}`);
      price += price < 10_000 ? 100 : 500;
    }
    const snap = await snapshot(b1, id);
    eq(snap.auction.extensionCount, 10, 'extension count stops at the cap');
    const d = await audit(a.seller, id);
    assert(new Date(d.auction.endsAt) > new Date(d.auction.originalEndsAt), 'ends_at moved');
    s.close();
    s2.close();
    return `extensions=${snap.auction.extensionCount}`;
  });

  await r.run(
    'EV-P2-24/26',
    'auction ends once with the right outcomes (sold / reserve not met / no bids)',
    async () => {
      const sold = await createLive(a.seller, { durationSec: 35, reservePrice: 5_000 });
      const noSale = await createLive(a.seller, { durationSec: 35, reservePrice: 900_000 });
      const none = await createLive(a.seller, { durationSec: 35 });
      const watcher = await connect(b3.token);
      const ended = collect<any>(watcher, 'auction:ended');
      for (const id of [sold, noSale, none]) await emit(watcher, 'room:join', { auctionId: id });
      const s = await connect(b1.token);
      await emit(s, 'bid:place', { auctionId: sold, amount: 5_000, clientBidId: newId() });
      await emit(s, 'bid:place', { auctionId: noSale, amount: 5_000, clientBidId: newId() });
      for (const id of [sold, noSale, none]) await waitStatus(a.seller, id, 'ENDED', 90_000);
      await sleep(1500);
      const byId = (id: number) => ended.filter((e) => e.auctionId === id);
      for (const id of [sold, noSale, none])
        eq(byId(id).length, 1, `exactly one auction:ended for ${id}`);
      eq([byId(sold)[0].outcome, byId(sold)[0].finalPrice], ['SOLD', 5_000], 'sold');
      eq(byId(sold)[0].winnerAlias, b1.user.displayName, 'winner alias');
      eq(
        [byId(noSale)[0].outcome, byId(noSale)[0].winnerAlias],
        ['RESERVE_NOT_MET', null],
        'reserve not met',
      );
      eq([byId(none)[0].outcome, byId(none)[0].finalPrice], ['NO_BIDS', null], 'no bids');
      const row = sql(
        `select outcome||':'||coalesce(winner_id::text,'-') from auctions where id=${noSale}`,
      );
      eq(row, 'RESERVE_NOT_MET:-', 'no winner stored when reserve not met');
      s.close();
      watcher.close();
    },
  );

  await r.run('EV-P2-17', '3 auctions live at once progress and close independently', async () => {
    const ids = await Promise.all([1, 2, 3].map(() => createLive(a.seller, { durationSec: 35 })));
    const socks = await Promise.all(a.bidders.map((b) => connect(b.token)));
    await Promise.all(
      ids.flatMap((id, i) => [
        emit(socks[i], 'bid:place', { auctionId: id, amount: 5_000, clientBidId: newId() }),
        emit(socks[(i + 1) % 3], 'maxbid:set', {
          auctionId: id,
          maxAmount: 9_000,
          clientBidId: newId(),
        }),
      ]),
    );
    for (const id of ids) await waitStatus(a.seller, id, 'ENDED', 90_000);
    for (const id of ids) {
      const d = await audit(a.seller, id);
      eq(d.auction.outcome, 'SOLD', `auction ${id} sold`);
      d.bids.forEach((bid, i) => eq(bid.seq, i + 1, 'seq gap-free'));
    }
    socks.forEach((s) => s.close());
  });

  await r.run('EV-P2-11', 'version gap -> snapshot matches the database', async () => {
    const id = await createLive(a.seller);
    const watcher = await connect(b3.token);
    await emit(watcher, 'room:join', { auctionId: id });
    const versions: number[] = [];
    let dropNext = true;
    // Test hook: the client drops the first update it would have received (a missed event).
    watcher.on('auction:update', (u: any) => {
      if (dropNext) {
        dropNext = false;
        return;
      }
      versions.push(u.version);
    });
    const s1 = await connect(b1.token);
    const s2 = await connect(b2.token);
    await emit(s1, 'bid:place', { auctionId: id, amount: 5_000, clientBidId: newId() });
    await emit(s2, 'bid:place', { auctionId: id, amount: 5_100, clientBidId: newId() });
    await sleep(500);
    eq(versions.length, 1, 'one update seen after the dropped one');
    const lastSeen = 1; // snapshot version at join (1: auction went LIVE)
    assert(versions[0] - lastSeen > 1, 'version gap detected on the client');
    const snapPromise = waitFor<any>(watcher, 'auction:snapshot', () => true);
    await emit(watcher, 'snapshot:get', { auctionId: id });
    const snap = await snapPromise;
    eq(
      snap.auction.version,
      Number(sql(`select version from auctions where id=${id}`)),
      'snapshot = db',
    );
    eq(snap.bids.length, 2, 'snapshot has both bids');
    [s1, s2, watcher].forEach((s) => s.close());
  });

  await r.run('EV-P2-26', 'configurable duration: ends at starts_at + duration', async () => {
    const id = await createLive(a.seller, { durationSec: 40 });
    const d = await audit(a.seller, id);
    eq(
      new Date(d.auction.endsAt).getTime() - new Date(d.auction.startsAt).getTime(),
      40_000,
      'duration',
    );
    await waitStatus(a.seller, id, 'ENDED', 90_000);
    const row = sql(
      `select extract(epoch from (now() - ends_at)) between 0 and 20 from auctions where id=${id}`,
    );
    eq(row, 't', 'closed shortly after ends_at');
  });

  void api;
}
