import { execFileSync } from 'node:child_process';
import { compose, sleep, sql } from './lib';

/** Operational helpers for the destructive scenarios (docker compose + BullMQ via the worker). */

/** Runs a small Node script inside the worker container (it has bullmq and the Redis hostname). */
export function workerNode(script: string): string {
  return execFileSync('docker', ['compose', 'exec', '-T', 'worker', 'node', '-e', script], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

const QUEUE_PRELUDE = `const {Queue}=require('bullmq');const c={host:'redis',port:6379};`;

/** Enqueues an extra auction-close job (a redelivery / duplicate) for an auction. */
export function enqueueExtraClose(auctionId: number, tag: string): void {
  workerNode(
    `${QUEUE_PRELUDE}const q=new Queue('auction-close',{connection:c});` +
      `q.add('close',{auctionId:${auctionId},endsAtMs:0},{jobId:'manual_${tag}'}).then(()=>q.close());`,
  );
}

/** Removes the close job for (auction, endsAtMs): simulates a missed reschedule (EC-P2-15). */
export function removeCloseJob(auctionId: number, endsAtMs: number): string {
  return workerNode(
    `${QUEUE_PRELUDE}const q=new Queue('auction-close',{connection:c});` +
      `q.getJob('close_${auctionId}_${endsAtMs}').then(async j=>{const had=!!j;if(j)await j.remove();` +
      `console.log(had?'removed':'absent');await q.close();});`,
  );
}

export function closeJobExists(auctionId: number, endsAtMs: number): boolean {
  return (
    workerNode(
      `${QUEUE_PRELUDE}const q=new Queue('auction-close',{connection:c});` +
        `q.getJob('close_${auctionId}_${endsAtMs}').then(async j=>{console.log(j?'yes':'no');await q.close();});`,
    ) === 'yes'
  );
}

export function auctionRow(id: number): {
  status: string;
  endsAtMs: number;
  version: number;
  extensionCount: number;
  bids: number;
} {
  const [status, endsAtMs, version, ext, bids] = sql(
    `select status, (extract(epoch from ends_at)*1000)::bigint, version, extension_count,
            (select count(*) from bids where auction_id=${id}) from auctions where id=${id}`,
  ).split('|');
  return {
    status,
    endsAtMs: Number(endsAtMs),
    version: Number(version),
    extensionCount: Number(ext),
    bids: Number(bids),
  };
}

export async function waitHealthy(service: string, ms = 90_000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const out = compose('ps', '--format', '{{.Service}} {{.Status}}');
    if (
      out
        .split('\n')
        .some(
          (l) => l.startsWith(`${service} `) && /healthy/.test(l) && !/unhealthy|starting/.test(l),
        )
    )
      return;
    await sleep(1000);
  }
  throw new Error(`${service} did not become healthy`);
}

export async function waitUntil(fn: () => boolean, ms: number, what: string): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return;
    await sleep(500);
  }
  throw new Error(`timeout waiting for ${what}`);
}
