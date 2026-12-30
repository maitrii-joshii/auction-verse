import { createRng } from '../seed/rng';
import type { BotPlan, BotRunOptions, TimingProfile } from './types';

/**
 * Bot planning (P3.1): each bot gets a valuation and a schedule. Bids are scheduled in valuation
 * order (with jitter), so the price climbs steadily and most max bids become a new record and are
 * accepted — the load test then exercises a long, contended bid log rather than a handful of
 * record-high bids. `timing` shapes where the cascade happens; `snipePct` of the bots also fire a
 * last-second manual bid to trigger anti-sniping. Deterministic for a given seed.
 */

/** Maps a normalized position in [0,1] to a point in the window, shaped by the timing profile. */
export function shapeFraction(profile: TimingProfile, position: number): number {
  switch (profile) {
    case 'uniform':
      return position;
    case 'backloaded':
      return position ** 0.35; // clustered toward the end of the auction
    case 'last-second':
      return 1 - (1 - position) * 0.05; // the final 5% of the window
  }
}

const roundTo = (value: number, step: number): number => Math.round(value / step) * step;

const clamp = (value: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, value));

export function planBots(opts: BotRunOptions): BotPlan[] {
  const rng = createRng(opts.seed);
  const span = Math.max(1, opts.endsAtMs - opts.startMs);
  const slot = span / Math.max(1, opts.count);

  const drafts = Array.from({ length: opts.count }, (_, i) => ({
    bidderIndex: i + 1,
    valuation: roundTo(rng.int(opts.minAmount, opts.maxAmount), 100),
  }));

  const byValuation = [...drafts].sort((a, b) => a.valuation - b.valuation);
  const plans = new Map<number, BotPlan>();

  byValuation.forEach((draft, rank) => {
    const position = opts.count === 1 ? 1 : rank / (opts.count - 1);
    const jitter = rng.int(-Math.floor(slot / 4), Math.floor(slot / 4));
    const primaryAt = clamp(
      opts.startMs + Math.floor(shapeFraction(opts.timing, position) * span) + jitter,
      opts.startMs,
      opts.endsAtMs - 1,
    );
    const manual = rng.int(1, 100) <= opts.manualPct;
    const snipes = rng.int(1, 100) <= opts.snipePct;

    plans.set(draft.bidderIndex, {
      bidderIndex: draft.bidderIndex,
      valuation: draft.valuation,
      primary: { atMs: primaryAt, kind: manual ? 'MANUAL' : 'MAX', amount: draft.valuation },
      snipe: snipes
        ? {
            // Jitter around `endsAt - snipeLeadMs`, always before the deadline.
            atMs: Math.max(opts.startMs, opts.endsAtMs - opts.snipeLeadMs + rng.int(-300, 300)),
            kind: 'MANUAL',
            amount: draft.valuation,
          }
        : null,
    });
  });

  return drafts.map((draft) => plans.get(draft.bidderIndex)!);
}
