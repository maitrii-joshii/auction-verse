import { describe, expect, it } from 'vitest';
import { isOfferActionable, isOfferExpired, isTerminal } from './offers';

const NOW = 1_000_000;

describe('offer state (P6.3, EC-P6-04, EC-P6-08)', () => {
  it('treats an OFFERED attempt past its TTL as expired', () => {
    const offer = { status: 'OFFERED' as const, offerExpiresAt: new Date(NOW) };
    expect(isOfferExpired(offer, NOW)).toBe(true);
    expect(isOfferExpired(offer, NOW - 1)).toBe(false);
    expect(isOfferActionable(offer, NOW)).toBe(false);
    expect(isOfferActionable(offer, NOW - 1)).toBe(true);
  });

  it('never treats a non-OFFERED attempt as an offer', () => {
    for (const status of ['PENDING', 'SUCCEEDED', 'FAILED', 'DECLINED', 'EXPIRED'] as const) {
      const offer = { status, offerExpiresAt: new Date(NOW) };
      expect(isOfferExpired(offer, NOW)).toBe(false);
      expect(isOfferActionable(offer, NOW)).toBe(false);
    }
  });

  it('marks success, failure, decline and expiry as terminal', () => {
    expect(isTerminal('SUCCEEDED')).toBe(true);
    expect(isTerminal('FAILED')).toBe(true);
    expect(isTerminal('DECLINED')).toBe(true);
    expect(isTerminal('EXPIRED')).toBe(true);
    expect(isTerminal('PENDING')).toBe(false);
    expect(isTerminal('OFFERED')).toBe(false);
  });
});
