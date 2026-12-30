import { assert, collect, compose, connect, emit, eq, newId, Reporter, sleep, sql } from './lib';
import { audit, createLive, waitStatus, type Actors } from './fixtures';
import {
  auctionRow,
  closeJobExists,
  enqueueExtraClose,
  removeCloseJob,
  waitHealthy,
  waitUntil,
} from './ops';

const dbPast = (endsAtMs: number) =>
  sql(`select clock_timestamp() >= to_timestamp(${endsAtMs}/1000.0)`) === 't';

/** Close-job and deadline scenarios (EV-P2-03, 04, 05, 06, 15). */
export async function runTiming(r: Reporter, a: Actors): Promise<void> {
  const [b1, , b3] = a.bidders;

  await r.run(
    'EV-P2-03',
    'bid after ends_at but before the close job ran is rejected',
    async () => {
      const id = await createLive(a.seller, { durationSec: 10 });
      const s = await connect(b1.token);
      compose('stop', 'worker');
      try {
        const { endsAtMs } = auctionRow(id);
        await waitUntil(() => dbPast(endsAtMs), 30_000, 'ends_at to pass');
        const ack = await emit(s, 'bid:place', {
          auctionId: id,
          amount: 5_000,
          clientBidId: newId(),
        });
        eq([ack.status, ack.reason], ['REJECTED', 'AUCTION_ENDED'], 'rejected as ended');
        eq(auctionRow(id).status, 'LIVE', 'still LIVE: the close job has not run');
      } finally {
        compose('start', 'worker');
      }
      await waitStatus(a.seller, id, 'ENDED', 60_000); // reconciliation on startup re-creates the close job
      eq(auctionRow(id).bids, 0, 'no bid stored');
      s.close();
    },
  );

  await r.run(
    'EV-P2-04',
    'bids racing the close: accepted+extended or rejected, never after the close',
    async () => {
      const ids = await Promise.all(
        [1, 2, 3, 4, 5, 6].map(() => createLive(a.seller, { durationSec: 8 })),
      );
      const socks = await Promise.all(a.bidders.map((b) => connect(b.token)));
      const results = await Promise.all(
        ids.map(async (id, n) => {
          const { endsAtMs } = auctionRow(id);
          await sleep(Math.max(0, endsAtMs - Date.now() - 120 + n * 40)); // straddle the deadline
          const acks = await Promise.all(
            socks.map((s, i) =>
              emit(s, 'bid:place', {
                auctionId: id,
                amount: 5_000 + i * 600,
                clientBidId: newId(),
              }),
            ),
          );
          return { id, acks };
        }),
      );
      let accepted = 0;
      for (const { id, acks } of results) {
        await waitStatus(a.seller, id, 'ENDED', 90_000);
        const d = await audit(a.seller, id);
        for (const ack of acks) {
          if (ack.status === 'ACCEPTED') {
            accepted++;
            assert(
              d.bids.some((b: any) => b.seq === ack.seq || ack.seq === undefined),
              'accepted bid is stored',
            );
          } else
            assert(
              ['AUCTION_ENDED', 'AUCTION_NOT_LIVE', 'BELOW_MINIMUM', 'ALREADY_LEADING'].includes(
                ack.reason,
              ),
              `reason ${ack.reason}`,
            );
        }
        const endsAt = new Date(d.auction.endsAt).getTime();
        assert(
          d.bids.every((b: any) => new Date(b.createdAt).getTime() < endsAt),
          `auction ${id}: bid at/after the final ends_at`,
        );
        assert(
          d.auction.extensionCount === 0 || endsAt > new Date(d.auction.originalEndsAt).getTime(),
          'extension moved ends_at',
        );
      }
      socks.forEach((s) => s.close());
      return `${accepted} accepted across ${ids.length} auctions`;
    },
  );

  await r.run('EV-P2-05', 'close job runs twice: no state change, one auction:ended', async () => {
    const id = await createLive(a.seller, { durationSec: 6 });
    const w = await connect(b3.token);
    const ended = collect<any>(w, 'auction:ended');
    await emit(w, 'room:join', { auctionId: id });
    await waitStatus(a.seller, id, 'ENDED', 60_000);
    const before = auctionRow(id);
    enqueueExtraClose(id, `dup1_${id}`);
    enqueueExtraClose(id, `dup2_${id}`);
    await sleep(3000);
    eq(auctionRow(id), before, 'row unchanged by re-run');
    eq(ended.length, 1, 'exactly one auction:ended');
    w.close();
  });

  await r.run(
    'EV-P2-06/15',
    'missed reschedule after an extension: old close job re-enqueues, auction closes at new ends_at',
    async () => {
      const id = await createLive(a.seller, { durationSec: 40 });
      const s = await connect(b1.token);
      const { endsAtMs: original } = auctionRow(id);
      await waitUntil(() => original - Date.now() < 26_000, 30_000, 'snipe window');
      const ack = await emit(s, 'bid:place', {
        auctionId: id,
        amount: 5_000,
        clientBidId: newId(),
      });
      eq(ack.status, 'ACCEPTED', 'snipe bid accepted');
      const extended = auctionRow(id);
      assert(extended.endsAtMs > original && extended.extensionCount === 1, 'ends_at extended');
      // Crash-after-commit: the extension's close job was never created. Kill the instance too.
      eq(removeCloseJob(id, extended.endsAtMs), 'removed', 'extension close job removed');
      compose('kill', ack.instanceId);
      try {
        await waitUntil(
          () => closeJobExists(id, extended.endsAtMs),
          original - Date.now() + 20_000,
          'old job to re-enqueue',
        );
        assert(auctionRow(id).status === 'LIVE', 'old close job did not close the auction');
        await waitStatus(a.seller, id, 'ENDED', 90_000);
        const done = auctionRow(id);
        eq(done.endsAtMs, extended.endsAtMs, 'closed at the extended ends_at');
        assert(dbPast(extended.endsAtMs), 'closed no earlier than the extended ends_at');
        eq(done.bids, 1, 'committed bid kept');
      } finally {
        compose('start', ack.instanceId);
        await waitHealthy(ack.instanceId);
      }
      s.close();
    },
  );
}
