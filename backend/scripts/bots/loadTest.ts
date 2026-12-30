import { BOT_COUNT } from '../seed/users';
import { api, BASE_URL, connect, emit, login, sleep, waitFor } from './net';
import { flagInt, flagOptionalInt, flagRange, flagStr, parseFlags } from './args';
import { buildSummary, formatSummary } from './report';
import { runBots } from './runner';
import { loginBots } from './sessions';
import { verifyLoadTest } from './verifier';
import type { AuditData, Session, TimingProfile } from './types';

/**
 * Self-verifying load test (P3.3 – P3.5, T-4, EV-P3-01):
 * creates an auction, runs N bots through Nginx, waits for `auction:ended`, reads the audit data,
 * runs the verifier and prints a summary table. Exits non-zero on any failure.
 *
 *   npm run load-test -- --bots 200 --duration 60 --snipe-pct 20
 *   (Windows PowerShell consumes one `--`: use `npm run load-test -- -- --bots 200`.)
 */

const TIMINGS: TimingProfile[] = ['uniform', 'backloaded', 'last-second'];
const SNIPE_WINDOW_SEC = Number(process.env.SNIPE_WINDOW_SEC ?? 30);
const MAX_EXTENSIONS = Number(process.env.SNIPE_MAX_EXTENSIONS ?? 10);

async function waitStatus(seller: Session, id: number, status: string, ms: number): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const r = await api('GET', `/auctions/${id}`, seller.token);
    if (r.status === 200 && r.body.auction.status === status) return;
    await sleep(250);
  }
  throw new Error(`auction #${id} did not reach ${status} within ${ms} ms`);
}

/** Time budget for the whole auction: base duration + every possible extension + slack. */
const endedTimeoutMs = (durationSec: number): number =>
  durationSec * 1000 + MAX_EXTENSIONS * SNIPE_WINDOW_SEC * 1000 + 90_000;

async function main(): Promise<number> {
  const flags = parseFlags(process.argv.slice(2));
  const bots = flagInt(flags, 'bots', 200);
  const durationSec = flagInt(flags, 'duration', 60);
  const snipePct = flagInt(flags, 'snipe-pct', 20);
  const timing = flagStr(flags, 'timing', 'uniform') as TimingProfile;
  const startPrice = flagInt(flags, 'start', 5_000);
  const reservePrice = flagOptionalInt(flags, 'reserve');
  const maxFlag = flagRange(flags, 'max');
  const minAmount = maxFlag?.min ?? startPrice;
  const maxAmount = maxFlag ? maxFlag.max : 200_000;
  const manualPct = flagInt(flags, 'manual-pct', 20);
  const snipeLeadMs = flagInt(flags, 'snipe-lead-ms', 1_500);
  const seed = flagStr(flags, 'seed', String(Date.now()));

  // Fail fast, before any bidding (EC-P3-06).
  if (bots < 1 || bots > BOT_COUNT)
    throw new Error(`--bots must be 1..${BOT_COUNT} (seeded bot users), got ${bots}`);
  if (!TIMINGS.includes(timing)) throw new Error(`--timing must be one of ${TIMINGS.join(', ')}`);
  if (snipePct < 0 || snipePct > 100) throw new Error('--snipe-pct must be 0..100');
  if (maxAmount < minAmount) throw new Error('--max must be at least its minimum');
  if (reservePrice !== null && reservePrice < startPrice)
    throw new Error('--reserve must be at least --start');

  console.log(
    `[load-test] ${BASE_URL}: ${bots} bots, duration ${durationSec}s, timing ${timing}, snipe ${snipePct}%`,
  );

  const seller = await login('seller1@auctionverse.test');
  const sessions = await loginBots(bots);
  console.log(`[load-test] logged in ${sessions.length} bot users`);

  const created = await api<{ auction: { id: number } }>('POST', '/auctions', seller.token, {
    title: `Load test ${bots} bots ${new Date().toISOString()}`,
    description: 'Created by the P3 load-test script',
    category: 'Watches',
    startingPrice: startPrice,
    reservePrice,
    durationSec,
  });
  if (created.status !== 201) throw new Error(`create auction failed: HTTP ${created.status}`);
  const auctionId = created.body.auction.id;

  const scheduled = await api('POST', `/auctions/${auctionId}/schedule`, seller.token, {});
  if (scheduled.status !== 200) throw new Error(`schedule failed: HTTP ${scheduled.status}`);
  await waitStatus(seller, auctionId, 'LIVE', 15_000);

  const snap = await api<{ auction: { endsAt: string } }>(
    'GET',
    `/auctions/${auctionId}`,
    seller.token,
  );
  const endsAtMs = Date.parse(snap.body.auction.endsAt);
  console.log(`[load-test] auction #${auctionId} LIVE, ends ${new Date(endsAtMs).toISOString()}`);

  // Watch for the end on a socket: a missing `auction:ended` must time out, not hang (EV-P3-03).
  const watcher = await connect(seller.token);
  const ended = waitFor<{ auctionId: number }>(
    watcher,
    'auction:ended',
    (e) => e.auctionId === auctionId,
    endedTimeoutMs(durationSec),
  );
  await emit(watcher, 'room:join', { auctionId }).catch(() => undefined);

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
  console.log(`[load-test] bots finished: ${sends.length} acked, ${lost} lost`);

  try {
    await ended;
  } catch {
    watcher.close();
    throw new Error(
      `no auction:ended for #${auctionId} within ${endedTimeoutMs(durationSec)} ms — is the worker running? (EC-P3-02)`,
    );
  }
  watcher.close();
  console.log('[load-test] auction:ended received');

  const auditRes = await api<AuditData>('GET', `/auctions/${auctionId}/audit`, seller.token);
  if (auditRes.status !== 200) {
    throw new Error(
      `audit failed: HTTP ${auditRes.status} (is ENABLE_TEST_ENDPOINTS=true? EC-P2-18)`,
    );
  }
  const audit = auditRes.body;

  console.log(`\n${formatSummary(buildSummary(audit, sends, lost, MAX_EXTENSIONS))}`);

  const result = verifyLoadTest({ audit, sends, lost, maxExtensions: MAX_EXTENSIONS });
  console.log('\n── Checks ─────────────────────────────────────────────────');
  for (const check of result.checks) {
    console.log(
      `${check.ok ? 'PASS' : 'FAIL'}  ${check.id.padEnd(20)} ${check.title}${check.detail ? `  (${check.detail})` : ''}`,
    );
  }
  const passed = result.checks.filter((c) => c.ok).length;
  console.log(
    `\n${passed}/${result.checks.length} checks passed — auction #${auctionId} (outcome ${audit.auction.outcome})`,
  );
  return result.ok ? 0 : 1;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(`[load-test] FAILED: ${(err as Error).message}`);
    process.exit(1);
  });
