import { describe, expect, it } from 'vitest';
import { validateAnnouncement } from './validator';

const facts = { amounts: [42_000], aliases: ['Bidder-17'] };

describe('auctioneer validator (P5.6, EV-P5-07)', () => {
  it('keeps a valid LLM sentence', () => {
    expect(validateAnnouncement('New high bid: $420.00 by Bidder-17!', facts)).toEqual({
      ok: true,
    });
    expect(validateAnnouncement('Going once at $420', facts)).toEqual({ ok: true });
  });

  it('rejects the wrong amount', () => {
    expect(validateAnnouncement('New high bid: $421.00 by Bidder-17', facts)).toEqual({
      ok: false,
      reason: 'UNKNOWN_AMOUNT',
    });
  });

  it('rejects an extra number', () => {
    expect(validateAnnouncement('$420 by Bidder-17, that is bid number 5', facts)).toEqual({
      ok: false,
      reason: 'UNKNOWN_AMOUNT',
    });
  });

  it('rejects a different bidder alias', () => {
    expect(validateAnnouncement('New high bid: $420 by Bidder-99', facts)).toEqual({
      ok: false,
      reason: 'UNKNOWN_ALIAS',
    });
  });

  it('rejects too-long output and HTML', () => {
    expect(validateAnnouncement('$420 '.repeat(100), facts)).toEqual({
      ok: false,
      reason: 'TOO_LONG',
    });
    expect(validateAnnouncement('<b>$420</b> by Bidder-17', facts)).toEqual({
      ok: false,
      reason: 'HTML',
    });
  });

  it('accepts a correction with no bids (no amount facts)', () => {
    expect(
      validateAnnouncement('A bid was withdrawn. There are no bids.', {
        amounts: [],
        aliases: [],
      }),
    ).toEqual({ ok: true });
  });
});
