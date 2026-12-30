import { inc } from '../domain';

/**
 * Rule-based fraud detection (§7.7, K10, P2-5, P2-6).
 *
 * The rules are pure functions of a feature set, so the same production detector runs in the worker
 * and in the fixed-seed fraud test. Prices are integer cents; all thresholds and weights come from
 * configuration.
 */

export type FraudRuleId = 'R1' | 'R2' | 'R3' | 'R4' | 'R5';

export interface FraudWeights {
  R1: number;
  R2: number;
  R3: number;
  R4: number;
  R5: number;
}

export interface FraudRuleThresholds {
  r2MinAuctions: number;
  r2MaxWinRate: number;
  r3MinBids: number;
  r3MinIncrementShare: number;
  r3MaxMedianDelaySec: number;
  r4WithinIncrements: number;
  r5MaxAccountAgeMin: number;
  r5MinBids: number;
  r5WindowMin: number;
}

export const DEFAULT_FRAUD_RULES: FraudRuleThresholds = {
  r2MinAuctions: 3,
  r2MaxWinRate: 0.1,
  r3MinBids: 4,
  r3MinIncrementShare: 0.8,
  r3MaxMedianDelaySec: 3,
  r4WithinIncrements: 1,
  r5MaxAccountAgeMin: 60,
  r5MinBids: 10,
  r5WindowMin: 5,
};

export interface FraudFeatures {
  sellerId: number;
  userId: number;
  /** R1: same signup IP or card fingerprint as the seller. */
  sharesSignupIp: boolean;
  sharesCardFingerprint: boolean;
  /** R2: how often the user bid in this seller's auctions vs how often they won. */
  sellerAuctionsParticipated: number;
  sellerAuctionsTotal: number;
  winsFromSeller: number;
  /** R3: pushing with minimum increments right after a rival. */
  bidCount: number;
  minIncrementBidCount: number;
  minIncrementMedianDelaySec: number | null;
  /** R4: the user's highest bid sits just below the final price. */
  highestBid: number | null;
  finalPrice: number | null;
  /** R5: account age and burst activity. */
  accountAgeMinutes: number;
  bidsInWindowCount: number;
}

export interface FraudSignal {
  rule: FraudRuleId;
  value: number;
  threshold: number;
  weight: number;
  detail: string;
}

export interface FraudEvaluation {
  score: number;
  threshold: number;
  flagged: boolean;
  signals: FraudSignal[];
  explanation: string;
}

export interface FraudOptions {
  weights: FraudWeights;
  threshold: number;
  rules: FraudRuleThresholds;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

function explanation(signals: FraudSignal[], score: number, threshold: number): string {
  if (signals.length === 0) return 'No fraud signals.';
  const parts = signals.map((s) => s.detail);
  return `${parts.join(' ')} Weighted score ${round2(score)} (threshold ${threshold}).`;
}

/** Evaluates R1–R5 and returns the weighted score, signals and a plain-language explanation. */
export function evaluateFraud(features: FraudFeatures, options: FraudOptions): FraudEvaluation {
  const { weights, threshold, rules } = options;
  const signals: FraudSignal[] = [];

  // R1 — linked to the seller.
  if (features.sharesSignupIp || features.sharesCardFingerprint) {
    signals.push({
      rule: 'R1',
      value: 1,
      threshold: 1,
      weight: weights.R1,
      detail: features.sharesSignupIp
        ? 'Shares a signup IP with the seller.'
        : 'Shares a card fingerprint with the seller.',
    });
  }

  // R2 — seller affinity with a low win rate.
  if (features.sellerAuctionsTotal >= rules.r2MinAuctions) {
    const winRate =
      features.sellerAuctionsParticipated === 0
        ? 1
        : features.winsFromSeller / features.sellerAuctionsParticipated;
    if (
      features.sellerAuctionsParticipated >= rules.r2MinAuctions &&
      winRate <= rules.r2MaxWinRate
    ) {
      signals.push({
        rule: 'R2',
        value: round2(winRate),
        threshold: rules.r2MaxWinRate,
        weight: weights.R2,
        detail: `Bid in ${features.sellerAuctionsParticipated}/${features.sellerAuctionsTotal} of the seller's auctions and won ${features.winsFromSeller}.`,
      });
    }
  }

  // R3 — minimum-increment pushing soon after a rival.
  const incrementShare =
    features.bidCount === 0 ? 0 : features.minIncrementBidCount / features.bidCount;
  if (
    features.bidCount >= rules.r3MinBids &&
    incrementShare >= rules.r3MinIncrementShare &&
    features.minIncrementMedianDelaySec !== null &&
    features.minIncrementMedianDelaySec <= rules.r3MaxMedianDelaySec
  ) {
    signals.push({
      rule: 'R3',
      value: round2(incrementShare),
      threshold: rules.r3MinIncrementShare,
      weight: weights.R3,
      detail: `${Math.round(incrementShare * 100)}% of bids at the minimum increment, median ${round2(features.minIncrementMedianDelaySec)} s after a rival.`,
    });
  }

  // R4 — stopped just below the final price after pushing it up.
  if (features.highestBid !== null && features.finalPrice !== null && features.bidCount >= 2) {
    const gap = features.finalPrice - features.highestBid;
    const within = rules.r4WithinIncrements * inc(Math.max(1, features.finalPrice));
    if (gap > 0 && gap <= within) {
      signals.push({
        rule: 'R4',
        value: gap,
        threshold: within,
        weight: weights.R4,
        detail: 'Last bid stopped within one increment of the final price.',
      });
    }
  }

  // R5 — new-account burst.
  if (
    features.accountAgeMinutes < rules.r5MaxAccountAgeMin &&
    features.bidsInWindowCount >= rules.r5MinBids
  ) {
    signals.push({
      rule: 'R5',
      value: features.bidsInWindowCount,
      threshold: rules.r5MinBids,
      weight: weights.R5,
      detail: `Account ${Math.round(features.accountAgeMinutes)} min old, ${features.bidsInWindowCount} bids in ${rules.r5WindowMin} min.`,
    });
  }

  const score = round2(signals.reduce((sum, signal) => sum + signal.weight, 0));
  return {
    score,
    threshold,
    flagged: score >= threshold,
    signals,
    explanation: explanation(signals, score, threshold),
  };
}
