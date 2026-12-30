import { BOT_COUNT } from '../seed/users';
import { api, login } from './net';
import { flagInt, flagOptionalInt, flagRange, flagStr, parseFlags } from './args';
import { formatSendSummary, summarizeSends } from './report';
import { runBots } from './runner';
import { loginBots } from './sessions';
import type { TimingProfile } from './types';

/**
 * Bidder bots for manual demos (P3.2, T-3, EV-P3-08): same engine as the load test, no verifier.
 * Bots bid on an already-live auction; watch the auction room to see the live updates.
 *
 *   npm run bots -- --auction <id> --bots 20 --max 10000-50000 --timing backloaded
 *   (Windows PowerShell consumes one `--`: use `npm run bots -- -- --auction <id> ...`.)
 */

const TIMINGS: TimingProfile[] = ['uniform', 'backloaded', 'last-second'];

async function main(): Promise<number> {
  const flags = parseFlags(process.argv.slice(2));
  const auctionId = flagOptionalInt(flags, 'auction');
  if (auctionId === null) throw new Error('--auction <id> is required');
  const bots = flagInt(flags, 'bots', 20);
  const timing = flagStr(flags, 'timing', 'uniform') as TimingProfile;
  const snipePct = flagInt(flags, 'snipe-pct', 0);
  const manualPct = flagInt(flags, 'manual-pct', 50);
  const snipeLeadMs = flagInt(flags, 'snipe-lead-ms', 1_500);
  const maxFlag = flagRange(flags, 'max');
  const seed = flagStr(flags, 'seed', String(Date.now()));

  if (bots < 1 || bots > BOT_COUNT)
    throw new Error(`--bots must be 1..${BOT_COUNT} (seeded bot users), got ${bots}`);
  if (!TIMINGS.includes(timing)) throw new Error(`--timing must be one of ${TIMINGS.join(', ')}`);
  if (snipePct < 0 || snipePct > 100) throw new Error('--snipe-pct must be 0..100');

  const viewer = await login('bidder1@auctionverse.test');
  const snap = await api<{ auction: { status: string; startingPrice: number; endsAt: string } }>(
    'GET',
    `/auctions/${auctionId}`,
    viewer.token,
  );
  if (snap.status !== 200) throw new Error(`auction #${auctionId} not found (HTTP ${snap.status})`);
  const auction = snap.body.auction;
  if (auction.status !== 'LIVE')
    throw new Error(`auction #${auctionId} is ${auction.status}, not LIVE`);

  const startPrice = auction.startingPrice;
  const minAmount = maxFlag?.min ?? startPrice;
  const maxAmount = maxFlag ? maxFlag.max : startPrice * 40;
  const endsAtMs = Date.parse(auction.endsAt);
  if (maxAmount < minAmount) throw new Error('--max must be at least its minimum');

  console.log(
    `[bots] auction #${auctionId} LIVE, ends ${new Date(endsAtMs).toISOString()}; starting ${bots} bots (${timing})`,
  );
  const sessions = await loginBots(bots);

  const { sends, lost } = await runBots(sessions, {
    auctionId,
    startMs: Date.now(),
    endsAtMs,
    count: bots,
    minAmount,
    maxAmount,
    timing,
    snipePct,
    snipeLeadMs,
    manualPct,
    seed,
  });

  console.log(`\n${formatSendSummary(summarizeSends(sends, lost))}`);
  console.log(`\n[bots] ${bots} bots done on auction #${auctionId}`);
  return lost === 0 ? 0 : 1;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(`[bots] FAILED: ${(err as Error).message}`);
    process.exit(1);
  });
