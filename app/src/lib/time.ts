/**
 * Client clock synchronisation (§7.3, K6). Pure functions only, so the whole behaviour is unit
 * tested without a browser: the NTP-style offset estimate (lowest-RTT sample among the last 5),
 * the dev clock-skew cancellation, the display countdown and the version-gap decision.
 *
 * The countdown is display-only. The server decides whether a bid was on time (§7.1), so nothing
 * here can affect correctness.
 */

export const MAX_PING_SAMPLES = 5;

/** One `time:ping` round trip. `t0`/`t1` are client-clock readings, `serverNow` is the server clock. */
export interface PingSample {
  t0: number;
  t1: number;
  serverNow: number;
}

export interface OffsetEstimate {
  offsetMs: number;
  rttMs: number;
}

/**
 * Parses the `?clockSkewMs=` dev setting. A missing, empty or non-numeric value is ignored and
 * treated as 0 (EC-P4-09); valid integers (including negatives) are kept as-is.
 */
export function parseSkewMs(raw: string | null | undefined): number {
  if (raw === null || raw === undefined) return 0;
  const trimmed = raw.trim();
  if (trimmed === '') return 0;
  const value = Number(trimmed);
  if (!Number.isFinite(value)) return 0;
  return Math.trunc(value);
}

/** Round-trip time of a ping sample. */
export function rttOf(sample: PingSample): number {
  return sample.t1 - sample.t0;
}

/** Offset estimate of a single sample: serverNow - midpoint of the client send/receive times. */
export function offsetOf(sample: PingSample): number {
  return sample.serverNow - (sample.t0 + sample.t1) / 2;
}

/** Appends a sample, keeping only the most recent `max` (default 5). */
export function pushSample(
  samples: PingSample[],
  sample: PingSample,
  max: number = MAX_PING_SAMPLES,
): PingSample[] {
  return [...samples, sample].slice(-max);
}

/**
 * Offset estimate from the sample with the lowest RTT among the provided samples (steadiest under
 * jitter, EC-P4-02). Returns null when there are no samples yet.
 */
export function estimateOffset(samples: PingSample[]): OffsetEstimate | null {
  if (samples.length === 0) return null;
  let best = samples[0];
  for (const sample of samples) {
    if (rttOf(sample) < rttOf(best)) best = sample;
  }
  return { offsetMs: offsetOf(best), rttMs: rttOf(best) };
}

/**
 * Estimated server time (epoch ms). The dev skew shifts the client clock, and the offset estimate
 * cancels it: `clientNow + skew + offset ≈ serverNow` (§7.3 point 4).
 */
export function serverNowMs(clientNow: number, skewMs: number, offsetMs: number): number {
  return clientNow + skewMs + offsetMs;
}

/** Remaining time until `endsAtEpochMs` in server time (may be negative once the deadline passed). */
export function remainingMs(
  endsAtEpochMs: number,
  clientNow: number,
  skewMs: number,
  offsetMs: number,
): number {
  return endsAtEpochMs - serverNowMs(clientNow, skewMs, offsetMs);
}

/** How the room should react to an incoming `auction:update` (§9, EC-P2-11). */
export type UpdateDecision = 'APPLY' | 'RESYNC' | 'IGNORE';

/**
 * - `IGNORE`: stale or duplicate version (already applied).
 * - `RESYNC`: a gap in versions — request a fresh snapshot.
 * - `APPLY`: the next expected version (or the first update before a snapshot, which is safe).
 */
export function decideUpdate(lastVersion: number | null, incomingVersion: number): UpdateDecision {
  if (lastVersion === null) return 'APPLY';
  if (incomingVersion <= lastVersion) return 'IGNORE';
  if (incomingVersion === lastVersion + 1) return 'APPLY';
  return 'RESYNC';
}
