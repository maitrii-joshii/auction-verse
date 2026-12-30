import { describe, expect, it } from 'vitest';
import { decideBid, type DecisionInput } from '../engine/decision';

const NOW = 1_000_000;

function input(over: Partial<DecisionInput> = {}): DecisionInput {
  return {
    auction: {
      status: 'LIVE',
      sellerId: 1,
      startingPrice: 10_000,
      currentPrice: 0,
      leaderId: null,
      endsAt: NOW + 120_000,
      extensionCount: 0,
      bidSeq: 0,
    },
    bids: [],
    maxBids: [],
    bidder: { id: 2, status: 'ACTIVE' },
    action: { type: 'MANUAL', amount: 10_000 },
    now: NOW,
    snipeWindowMs: 30_000,
    snipeMaxExtensions: 10,
    ...over,
  };
}

describe('card before bidding (P6.2, EC-P6-01)', () => {
  it('rejects a bidder with no saved card when payments are enabled', () => {
    expect(
      decideBid(input({ paymentsEnabled: true, bidder: { id: 2, status: 'ACTIVE' } })),
    ).toEqual({ accepted: false, reason: 'CARD_REQUIRED' });
    expect(
      decideBid(
        input({
          paymentsEnabled: true,
          bidder: { id: 2, status: 'ACTIVE', hasPaymentMethod: false },
          action: { type: 'MAX', amount: 20_000 },
        }),
      ),
    ).toEqual({ accepted: false, reason: 'CARD_REQUIRED' });
  });

  it('accepts a bidder with a saved card when payments are enabled', () => {
    const decision = decideBid(
      input({
        paymentsEnabled: true,
        bidder: { id: 2, status: 'ACTIVE', hasPaymentMethod: true },
      }),
    );
    expect(decision.accepted).toBe(true);
  });

  it('does not require a card when payments are disabled', () => {
    const decision = decideBid(input({ paymentsEnabled: false }));
    expect(decision.accepted).toBe(true);
  });
});
