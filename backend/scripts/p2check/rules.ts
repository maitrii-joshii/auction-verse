import { api, assert, connect, emit, eq, newId, Reporter, sql } from './lib';
import { createLive, waitStatus, type Actors } from './fixtures';

/** Rejection reasons and handshake / room behaviour (EV-P2-07..10). */
export async function runRules(r: Reporter, a: Actors): Promise<void> {
  const [b1, , b3] = a.bidders;

  await r.run(
    'EV-P2-07',
    'bid on DRAFT / SCHEDULED / ENDED / CANCELLED / unknown auctions',
    async () => {
      const draft = (
        await api('POST', '/auctions', a.seller.token, {
          title: 'Draft',
          description: 'd',
          category: 'Art',
          startingPrice: 1000,
        })
      ).body.auction.id;
      const scheduled = await createLive(a.seller, { startInSec: 120 });
      const ended = await createLive(a.seller, { durationSec: 2 });
      await waitStatus(a.seller, ended, 'ENDED', 40_000);
      const cancelled = (
        await api('POST', '/auctions', a.seller.token, {
          title: 'C',
          description: 'd',
          category: 'Art',
          startingPrice: 1000,
        })
      ).body.auction.id;
      await api('POST', `/auctions/${cancelled}/cancel`, a.seller.token);

      const s = await connect(b1.token);
      const reasons: string[] = [];
      for (const id of [draft, scheduled, ended, cancelled]) {
        const ack = await emit(s, 'bid:place', {
          auctionId: id,
          amount: 5_000,
          clientBidId: newId(),
        });
        assert(ack.status === 'REJECTED', `auction ${id} rejected`);
        reasons.push(ack.reason);
      }
      eq(reasons, Array(4).fill('AUCTION_NOT_LIVE'), 'reasons');
      const missing = await emit(s, 'bid:place', {
        auctionId: 999_999,
        amount: 5_000,
        clientBidId: newId(),
      });
      eq(missing.reason, 'AUCTION_NOT_FOUND', 'unknown auction');
      s.close();
    },
  );

  await r.run('EV-P2-08', 'suspended bidder: bid and max bid rejected', async () => {
    const id = await createLive(a.seller);
    const s = await connect(b3.token);
    sql(`update users set status='SUSPENDED' where id=${b3.user.id}`);
    try {
      const m = await emit(s, 'bid:place', { auctionId: id, amount: 5_000, clientBidId: newId() });
      const x = await emit(s, 'maxbid:set', {
        auctionId: id,
        maxAmount: 9_000,
        clientBidId: newId(),
      });
      eq([m.reason, x.reason], ['USER_SUSPENDED', 'USER_SUSPENDED'], 'both rejected');
      let connected = true;
      await connect(b3.token).catch(() => (connected = false));
      assert(!connected, 'suspended user cannot open a new socket');
    } finally {
      sql(`update users set status='ACTIVE' where id=${b3.user.id}`);
      s.close();
    }
  });

  await r.run('EV-P2-09', 'handshake without / with invalid token refused', async () => {
    for (const token of [undefined, 'garbage.token.value']) {
      let connected = true;
      await connect(token).catch(() => (connected = false));
      assert(!connected, `connected with token ${token}`);
    }
  });

  await r.run('EV-P2-10', 'room:join for an unknown auction', async () => {
    const s = await connect(b1.token);
    eq((await emit(s, 'room:join', { auctionId: 987_654 })).status, 'ERROR', 'error ack');
    eq(
      (await emit(s, 'room:join', { auctionId: 'x' })).reason,
      'INVALID_PAYLOAD',
      'invalid payload',
    );
    s.close();
  });
}
