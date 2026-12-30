import { api, assert, eq, Reporter, sql } from './lib';
import { createLive, snapshot, waitStatus, type Actors } from './fixtures';

const base = { title: 'REST check', description: 'd', category: 'Art', startingPrice: 1_000 };

/** REST scheduling, editing and access rules (EV-P2-16, 25, 28; EV-P2-18 is checked separately). */
export async function runRest(r: Reporter, a: Actors): Promise<void> {
  const [b1] = a.bidders;

  await r.run('EV-P2-16', 'invalid schedule / create requests get 400', async () => {
    const id = (await api('POST', '/auctions', a.seller.token, base)).body.auction.id;
    const past = new Date(Date.now() - 60_000).toISOString();
    const cases: [string, unknown][] = [
      ['duration 0', { durationSec: 0 }],
      ['duration negative', { durationSec: -5 }],
      ['past startsAt', { startsAt: past }],
      ['bad startsAt', { startsAt: 'tomorrow' }],
    ];
    for (const [name, body] of cases) {
      const res = await api('POST', `/auctions/${id}/schedule`, a.seller.token, body);
      eq(res.status, 400, name);
    }
    eq(
      (await api('POST', '/auctions', a.seller.token, { title: 'x' })).status,
      400,
      'missing fields',
    );
    eq(
      (await api('GET', `/auctions/${id}`, a.seller.token)).body.auction.status,
      'DRAFT',
      'still DRAFT',
    );
  });

  await r.run(
    'EV-P2-28',
    'edits rejected once LIVE / ENDED; allowed in DRAFT / SCHEDULED',
    async () => {
      const draft = (await api('POST', '/auctions', a.seller.token, base)).body.auction.id;
      const edit = { startingPrice: 2_000, reservePrice: 9_000, durationSec: 90 };
      eq(
        (await api('PATCH', `/auctions/${draft}`, a.seller.token, edit)).status,
        200,
        'DRAFT edit',
      );
      const future = new Date(Date.now() + 300_000).toISOString();
      eq(
        (await api('POST', `/auctions/${draft}/schedule`, a.seller.token, { startsAt: future }))
          .status,
        200,
        'schedule',
      );
      eq(
        (await api('PATCH', `/auctions/${draft}`, a.seller.token, { durationSec: 120 })).status,
        200,
        'SCHEDULED edit',
      );
      eq(
        sql(
          `select (ends_at - starts_at) = interval '120 seconds' from auctions where id=${draft}`,
        ),
        't',
        'ends_at follows',
      );

      const live = await createLive(a.seller, { durationSec: 40 });
      for (const body of [{ startingPrice: 1 }, { reservePrice: 5 }, { durationSec: 999 }]) {
        eq(
          (await api('PATCH', `/auctions/${live}`, a.seller.token, body)).status,
          409,
          `LIVE ${JSON.stringify(body)}`,
        );
      }
      await waitStatus(a.seller, live, 'ENDED', 90_000);
      eq(
        (await api('PATCH', `/auctions/${live}`, a.seller.token, { startingPrice: 1 })).status,
        409,
        'ENDED',
      );
      eq(
        (await api('POST', `/auctions/${live}/schedule`, a.seller.token, {})).status,
        409,
        'reschedule ended',
      );
    },
  );

  await r.run('EV-P2-25', 'CRUD, listing and access control', async () => {
    const id = (await api('POST', '/auctions', a.seller.token, base)).body.auction.id;
    eq((await api('POST', '/auctions', b1.token, base)).status, 403, 'bidder cannot create');
    eq((await api('POST', '/auctions', undefined, base)).status, 401, 'anonymous cannot create');
    eq(
      (await api('PATCH', `/auctions/${id}`, a.seller2.token, { title: 'hijack' })).status,
      404,
      "other seller's auction",
    );
    eq((await api('GET', `/auctions/${id}`, b1.token)).status, 404, 'DRAFT hidden from bidders');
    const live = await createLive(a.seller, { durationSec: 60 });
    const upcoming = await createLive(a.seller, { startInSec: 300 });
    const liveList = (await api('GET', '/auctions?status=live', b1.token)).body.auctions.map(
      (x: any) => x.id,
    );
    const upList = (await api('GET', '/auctions?status=upcoming', b1.token)).body.auctions.map(
      (x: any) => x.id,
    );
    assert(liveList.includes(live) && !liveList.includes(upcoming), 'live list');
    assert(upList.includes(upcoming) && !upList.includes(live), 'upcoming list');
    const mine = (await api('GET', '/seller/auctions', a.seller.token)).body.auctions.map(
      (x: any) => x.id,
    );
    assert(mine.includes(id) && mine.includes(live), "seller's own listings");
    const other = (await api('GET', '/seller/auctions', a.seller2.token)).body.auctions.map(
      (x: any) => x.id,
    );
    assert(!other.includes(id), 'other seller does not see it');
    eq(
      (await api('GET', '/seller/auctions', b1.token)).status,
      403,
      'bidder blocked from seller list',
    );
    eq((await api('GET', '/auctions/abc', b1.token)).status, 404, 'bad id');
    const snap = await snapshot(b1, live);
    assert(
      snap.auction.serverNow > 0 && snap.auction.minNextBid === 5_000,
      'snapshot has serverNow/minNextBid',
    );
    eq((await api('GET', `/auctions/${live}/bids`, b1.token)).status, 200, 'bid history');
  });
}
