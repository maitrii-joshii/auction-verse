import { describe, expect, it } from 'vitest';
import { DEFAULT_FRAUD_RULES, evaluateFraud, type FraudFeatures, type FraudOptions } from './rules';

const options: FraudOptions = {
  threshold: 0.5,
  weights: { R1: 0.35, R2: 0.2, R3: 0.15, R4: 0.1, R5: 0.2 },
  rules: DEFAULT_FRAUD_RULES,
};

const clean: FraudFeatures = {
  sellerId: 1,
  userId: 2,
  sharesSignupIp: false,
  sharesCardFingerprint: false,
  sellerAuctionsParticipated: 1,
  sellerAuctionsTotal: 5,
  winsFromSeller: 0,
  bidCount: 1,
  minIncrementBidCount: 0,
  minIncrementMedianDelaySec: null,
  highestBid: 10_000,
  finalPrice: 20_000,
  accountAgeMinutes: 120,
  bidsInWindowCount: 1,
};

describe('fraud rules R1–R5 (P5.8, EV-P5-14)', () => {
  it('fires R1 only for a seller link', () => {
    const fired = evaluateFraud({ ...clean, sharesSignupIp: true }, options);
    expect(fired.signals.map((s) => s.rule)).toEqual(['R1']);
    expect(fired.flagged).toBe(false);
    expect(evaluateFraud(clean, options).signals).toEqual([]);
  });

  it('fires R2 only for seller affinity with a low win rate', () => {
    const positive = evaluateFraud(
      { ...clean, sellerAuctionsParticipated: 6, sellerAuctionsTotal: 7, winsFromSeller: 0 },
      options,
    );
    expect(positive.signals.map((s) => s.rule)).toContain('R2');

    const hasWins = evaluateFraud(
      { ...clean, sellerAuctionsParticipated: 6, sellerAuctionsTotal: 7, winsFromSeller: 3 },
      options,
    );
    expect(hasWins.signals.map((s) => s.rule)).not.toContain('R2');

    // A new user with little history must not trigger R2 (EC-P5-16).
    const newUser = evaluateFraud(
      { ...clean, sellerAuctionsParticipated: 1, sellerAuctionsTotal: 1, winsFromSeller: 0 },
      options,
    );
    expect(newUser.signals.map((s) => s.rule)).not.toContain('R2');
  });

  it('fires R3 only for minimum-increment pushing soon after a rival', () => {
    const positive = evaluateFraud(
      {
        ...clean,
        bidCount: 10,
        minIncrementBidCount: 9,
        minIncrementMedianDelaySec: 1.2,
      },
      options,
    );
    expect(positive.signals.map((s) => s.rule)).toContain('R3');

    const slow = evaluateFraud(
      { ...clean, bidCount: 10, minIncrementBidCount: 9, minIncrementMedianDelaySec: 9 },
      options,
    );
    expect(slow.signals.map((s) => s.rule)).not.toContain('R3');
  });

  it('fires R4 only when the last bid stops within one increment of the final price', () => {
    const positive = evaluateFraud(
      { ...clean, bidCount: 3, highestBid: 42_000, finalPrice: 42_500 },
      options,
    );
    expect(positive.signals.map((s) => s.rule)).toContain('R4');

    const far = evaluateFraud(
      { ...clean, bidCount: 3, highestBid: 40_000, finalPrice: 42_500 },
      options,
    );
    expect(far.signals.map((s) => s.rule)).not.toContain('R4');
  });

  it('fires R5 only for a new-account burst', () => {
    const positive = evaluateFraud(
      { ...clean, accountAgeMinutes: 10, bidsInWindowCount: 25 },
      options,
    );
    expect(positive.signals.map((s) => s.rule)).toContain('R5');
    expect(
      evaluateFraud({ ...clean, accountAgeMinutes: 10, bidsInWindowCount: 2 }, options).signals,
    ).toEqual([]);
  });

  it('keeps a single-signal honest bidder below the threshold', () => {
    const aggressiveHonest = evaluateFraud(
      { ...clean, bidCount: 8, minIncrementBidCount: 8, minIncrementMedianDelaySec: 1 },
      options,
    );
    expect(aggressiveHonest.signals.map((s) => s.rule)).toEqual(['R3']);
    expect(aggressiveHonest.flagged).toBe(false);
  });

  it('flags a combination and generates a readable explanation', () => {
    const result = evaluateFraud(
      {
        ...clean,
        sharesSignupIp: true,
        sellerAuctionsParticipated: 6,
        sellerAuctionsTotal: 7,
        accountAgeMinutes: 10,
        bidsInWindowCount: 25,
      },
      options,
    );
    expect(result.signals.map((s) => s.rule)).toEqual(['R1', 'R2', 'R5']);
    expect(result.score).toBe(0.75);
    expect(result.flagged).toBe(true);
    expect(result.explanation).toContain('Shares a signup IP');
    expect(result.explanation).toContain('threshold 0.5');
  });
});
