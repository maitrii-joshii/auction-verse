import { execFileSync } from 'node:child_process';
import { io } from 'socket.io-client';
import {
  BASE_URL,
  api,
  assert,
  compose,
  connectOnEachInstance,
  emit,
  eq,
  newId,
  Reporter,
  sql,
} from './lib';
import { audit, createLive, waitStatus, type Actors } from './fixtures';
import { auctionRow, waitHealthy, waitUntil } from './ops';

/** Failover, Redis restart and the audit-flag scenarios (EV-P2-12, 14, 18). */
export async function runInfra(r: Reporter, a: Actors): Promise<void> {
  const [b1, b2] = a.bidders;

  await r.run('EV-P2-18', 'audit endpoint is absent when ENABLE_TEST_ENDPOINTS=false', async () => {
    const id = await createLive(a.seller, { durationSec: 30 });
    const name = `p2check-noaudit-${Date.now()}`;
    compose(
      'run',
      '-d',
      '--no-deps',
      '--name',
      name,
      '-p',
      '3999:3000',
      '-e',
      'ENABLE_TEST_ENDPOINTS=false',
      '-e',
      'INSTANCE_ID=api-flag',
      'api-1',
    );
    try {
      let up = false;
      await waitUntil(
        () => {
          try {
            execFileSync(
              'docker',
              [
                'exec',
                name,
                'node',
                '-e',
                "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))",
              ],
              { stdio: 'ignore' },
            );
            up = true;
          } catch {
            /* not up yet */
          }
          return up;
        },
        40_000,
        'flag-off instance',
      );
      const res = await fetch(`http://localhost:3999/api/auctions/${id}/audit`, {
        headers: { authorization: `Bearer ${a.seller.token}` },
      });
      eq(res.status, 404, 'audit with flag off');
      eq(
        (await api('GET', `/auctions/${id}/audit`, a.seller.token)).status,
        200,
        'audit with flag on (main stack)',
      );
      eq(
        (await api('GET', `/auctions/${id}/audit`, b1.token)).status,
        404,
        'bidder cannot read audit',
      );
    } finally {
      execFileSync('docker', ['rm', '-f', name], { stdio: 'ignore' });
    }
  });

  await r.run(
    'EV-P2-12',
    'instance failover: clients reconnect, rejoin, get a snapshot; no bid lost',
    async () => {
      const id = await createLive(a.seller, { durationSec: 75 });
      const found = await connectOnEachInstance(b1.token);
      Object.values(found).forEach((s) => s.close());

      // Reconnecting clients (like the SPA): rejoin the room on every (re)connect.
      const open = (token: string) => {
        const socket = io(BASE_URL, {
          transports: ['websocket'],
          auth: { token },
          reconnectionDelay: 300,
          reconnectionDelayMax: 1000,
        });
        const snapshots: any[] = [];
        let disconnects = 0;
        socket.on('disconnect', () => disconnects++);
        socket.on('auction:snapshot', (s: any) => snapshots.push(s));
        socket.on('connect', () => socket.emit('room:join', { auctionId: id }, () => undefined));
        return { socket, snapshots, disconnects: () => disconnects };
      };
      const clients = Array.from({ length: 6 }, (_, i) => open((i % 2 ? b1 : b2).token));
      await waitUntil(
        () => clients.every((c) => c.snapshots.length >= 1),
        15_000,
        'initial snapshots',
      );

      const bidder = clients[0].socket;
      const first = await emit(bidder, 'bid:place', {
        auctionId: id,
        amount: 5_000,
        clientBidId: newId(),
      });
      eq(first.status, 'ACCEPTED', 'bid before failover');

      compose('stop', 'api-1');
      try {
        await waitUntil(
          () => clients.every((c) => c.socket.connected),
          30_000,
          'clients reconnected',
        );
        await waitUntil(
          () =>
            clients.some((c) => c.disconnects() > 0) &&
            clients.every((c) => c.socket.connected) &&
            clients.filter((c) => c.disconnects() > 0).every((c) => c.snapshots.length >= 2),
          30_000,
          'dropped clients to reconnect, rejoin and receive a fresh snapshot',
        );
        const ack = await emit(clients[1].socket, 'bid:place', {
          auctionId: id,
          amount: 5_500,
          clientBidId: newId(),
        });
        eq([ack.status, ack.instanceId], ['ACCEPTED', 'api-2'], 'bid served by api-2');
        const probe = clients[2];
        const before = probe.snapshots.length;
        await emit(probe.socket, 'snapshot:get', { auctionId: id });
        await waitUntil(() => probe.snapshots.length > before, 10_000, 'snapshot after bid');
        const latest = probe.snapshots[probe.snapshots.length - 1];
        eq(
          latest.auction.version,
          auctionRow(id).version,
          'snapshot equals database after failover',
        );
        eq(latest.bids.length, 2, 'snapshot contains both committed bids');
      } finally {
        compose('start', 'api-1');
        await waitHealthy('api-1');
      }
      await waitStatus(a.seller, id, 'ENDED', 120_000);
      const d = await audit(a.seller, id);
      eq(d.bids.length, 2, 'no committed bid lost');
      clients.forEach((c) => c.socket.close());
    },
  );

  await r.run(
    'EV-P2-14',
    'Redis restart: close jobs re-created by periodic reconciliation',
    async () => {
      const id = await createLive(a.seller, { durationSec: 70 });
      const s = Object.values(await connectOnEachInstance(b1.token))[0];
      await emit(s, 'bid:place', { auctionId: id, amount: 5_000, clientBidId: newId() });
      const endsAt = auctionRow(id).endsAtMs;
      compose('restart', 'redis'); // worker keeps running; delayed jobs are lost
      await waitHealthy('redis');
      await waitStatus(a.seller, id, 'ENDED', 120_000);
      const closedAt = Number(
        sql(`select (extract(epoch from updated_at)*1000)::bigint from auctions where id=${id}`),
      );
      assert(closedAt >= endsAt, 'closed at/after ends_at');
      const late = closedAt - endsAt;
      assert(late < 60_000, `closed within the reconcile interval (late by ${late} ms)`);
      s.close();
      return `closed ${late} ms after ends_at`;
    },
  );
}
