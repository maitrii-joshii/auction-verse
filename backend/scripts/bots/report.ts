import type { AuditData, BotSend } from './types';

/** Summary table for the bot engine and the load test (P3.5). */

export interface SendSummary {
  sent: number;
  lost: number;
  accepted: number;
  rejected: number;
  rejectedByReason: Record<string, number>;
  perInstance: Record<string, number>;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
}

export interface LoadTestSummary extends SendSummary {
  extensions: number;
  maxExtensions: number;
  outcome: string;
  winnerId: number | null;
  finalPrice: number | null;
}

/** Nearest-rank percentile; 0 for an empty sample. */
export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  const index = Math.min(sorted.length - 1, Math.max(0, rank - 1));
  return sorted[index];
}

export function summarizeSends(sends: BotSend[], lost: number): SendSummary {
  const rejectedByReason: Record<string, number> = {};
  const perInstance: Record<string, number> = {};
  let accepted = 0;

  for (const send of sends) {
    perInstance[send.ack.instanceId] = (perInstance[send.ack.instanceId] ?? 0) + 1;
    if (send.ack.status === 'ACCEPTED') {
      accepted += 1;
    } else {
      const reason = send.ack.reason ?? 'UNKNOWN';
      rejectedByReason[reason] = (rejectedByReason[reason] ?? 0) + 1;
    }
  }

  const latencies = sends.map((s) => s.latencyMs);
  return {
    sent: sends.length + lost,
    lost,
    accepted,
    rejected: sends.length - accepted,
    rejectedByReason,
    perInstance,
    p50Ms: percentile(latencies, 50),
    p95Ms: percentile(latencies, 95),
    maxMs: latencies.length > 0 ? Math.max(...latencies) : 0,
  };
}

export function buildSummary(
  audit: AuditData,
  sends: BotSend[],
  lost: number,
  maxExtensions: number,
): LoadTestSummary {
  return {
    ...summarizeSends(sends, lost),
    extensions: audit.auction.extensionCount,
    maxExtensions,
    outcome: audit.auction.outcome ?? '-',
    winnerId: audit.auction.winnerId,
    finalPrice: audit.auction.finalPrice,
  };
}

const fmt = (n: number): string => n.toLocaleString('en-US');

function pair(label: string, value: string): string {
  return `  ${label.padEnd(30)} ${value}`;
}

function kv(map: Record<string, number>): string {
  const entries = Object.entries(map).sort((a, b) => b[1] - a[1]);
  return entries.length > 0 ? entries.map(([k, v]) => `${k}: ${v}`).join(', ') : 'none';
}

export function formatSendSummary(s: SendSummary): string {
  return [
    '── Bid sends ──────────────────────────────────────────────',
    pair('sent / acked / lost', `${fmt(s.sent)} / ${fmt(s.sent - s.lost)} / ${fmt(s.lost)}`),
    pair('accepted / rejected', `${fmt(s.accepted)} / ${fmt(s.rejected)}`),
    pair('rejected by reason', kv(s.rejectedByReason)),
    pair('per instance', kv(s.perInstance)),
    pair('ack latency p50/p95/max', `${s.p50Ms} / ${s.p95Ms} / ${s.maxMs} ms`),
  ].join('\n');
}

export function formatSummary(s: LoadTestSummary): string {
  return [
    formatSendSummary(s),
    '── Auction ────────────────────────────────────────────────',
    pair('extensions', `${s.extensions} / ${s.maxExtensions}`),
    pair('outcome', s.outcome),
    pair(
      'winner / final price',
      `${s.winnerId !== null ? `#${s.winnerId}` : '-'} / ${s.finalPrice !== null ? fmt(s.finalPrice) : '-'}`,
    ),
  ].join('\n');
}
