import {
  assert,
  collect,
  connect,
  connectOnEachInstance,
  emit,
  eq,
  newId,
  Reporter,
  sleep,
  sql,
} from './lib';
import { audit, createLive, type Actors } from './fixtures';

/** Ordering and exactly-once scenarios (EV-P2-01, 02, 22, 23). */
export async function runOrdering(r: Reporter, a: Actors): Promise<void> {
  const [b1, b2] = a.bidders;

  await r.run('EV-P2-01', 'same-amount bids on different instances', async () => {
    const id = await createLive(a.seller);
    const s1 = await connectOnEachInstance(b1.token);
    const s2 = await connectOnEachInstance(b2.token);
    assert(s1['api-1'] && s1['api-2'] && s2['api-1'] && s2['api-2'], 'sockets on both instances');
    const watcher = s2['api-2'];
    const joined = await emit(watcher, 'room:join', { auctionId: id });
    const updates = collect<any>(watcher, 'auction:update');
    const [x, y] = await Promise.all([
      emit(s1['api-1'], 'bid:place', { auctionId: id, amount: 5_000, clientBidId: newId() }),
      emit(s2['api-2'], 'bid:place', { auctionId: id, amount: 5_000, clientBidId: newId() }),
    ]);
    eq([x.status, y.status].sort(), ['ACCEPTED', 'REJECTED'], 'one accepted, one rejected');
    const rejected = x.status === 'REJECTED' ? x : y;
    eq(rejected.reason, 'BELOW_MINIMUM', 'rejection reason');
    await sleep(500);
    eq(sql(`select count(*) from bids where auction_id=${id}`), '1', 'one bid row');
    assert(
      updates.length === 1 && updates[0].version === joined.version + 1,
      'watcher got exactly one update (next version)',
    );
    [...Object.values(s1), ...Object.values(s2)].forEach((s) => s.close());
    return `acks from ${x.instanceId}/${y.instanceId}`;
  });

  await r.run('EV-P2-02/22', 'retry with the same clientBidId via the other instance', async () => {
    const id = await createLive(a.seller);
    const socks = await connectOnEachInstance(b1.token);
    const clientBidId = newId();
    const payload = { auctionId: id, amount: 5_000, clientBidId };
    const first = await emit(socks['api-1'], 'bid:place', payload);
    const second = await emit(socks['api-2'], 'bid:place', payload);
    eq(second, first, 'identical ack (same seq, version, instanceId)');
    eq(sql(`select count(*) from bids where auction_id=${id}`), '1', 'one bid row');
    const bad = { auctionId: id, amount: 1, clientBidId: newId() };
    const r1 = await emit(socks['api-1'], 'bid:place', bad);
    const r2 = await emit(socks['api-2'], 'bid:place', bad);
    eq(r2, r1, 'rejected ack replayed');
    Object.values(socks).forEach((s) => s.close());
  });

  await r.run('EV-P2-23', 'concurrent bids: seq 1..k, no gaps, prices never decrease', async () => {
    const id = await createLive(a.seller);
    const socks = await Promise.all(a.bidders.map((b) => connect(b.token)));
    const acks = await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        i % 2
          ? emit(socks[i % 3], 'bid:place', {
              auctionId: id,
              amount: 5_000 + 100 * i,
              clientBidId: newId(),
            })
          : emit(socks[i % 3], 'maxbid:set', {
              auctionId: id,
              maxAmount: 5_000 + 100 * i,
              clientBidId: newId(),
            }),
      ),
    );
    assert(acks.length === 30 && acks.every((x) => x.status), 'every request got exactly one ack');
    const d = await audit(a.seller, id);
    d.bids.forEach((bid, i) => eq(bid.seq, i + 1, `seq at index ${i}`));
    for (let i = 1; i < d.bids.length; i++)
      assert(d.bids[i].amount >= d.bids[i - 1].amount, 'prices never decrease');
    eq(d.auction.bidSeq, d.bids.length, 'bid_seq matches rows');
    socks.forEach((s) => s.close());
    return `${d.bids.length} bid rows`;
  });
}
