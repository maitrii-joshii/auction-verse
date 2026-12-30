import { describe, expect, it } from 'vitest';
import { buildFallbackDraft, inferCategory, parseListingDraft } from './listing';

describe('listing draft parsing (P5.2, EV-P5-03)', () => {
  it('accepts a schema-valid JSON answer, including a fenced one', () => {
    const raw = JSON.stringify({
      title: 'Vintage Omega watch',
      description: 'Steel case, automatic movement.',
      category: 'Watches',
      keywords: ['omega', 'watch'],
    });
    expect(parseListingDraft(raw).ok).toBe(true);
    expect(parseListingDraft('```json\n' + raw + '\n```').ok).toBe(true);
  });

  it('rejects invalid JSON', () => {
    expect(parseListingDraft('not json at all')).toEqual({ ok: false, reason: 'INVALID_JSON' });
    expect(parseListingDraft(null)).toEqual({ ok: false, reason: 'EMPTY' });
  });

  it('rejects an unknown category, so it can never be stored', () => {
    const raw = JSON.stringify({
      title: 'Mystery item',
      description: 'Something',
      category: 'Spaceships',
      keywords: [],
    });
    expect(parseListingDraft(raw)).toEqual({ ok: false, reason: 'UNKNOWN_CATEGORY' });
  });

  it('builds a fallback draft from the seller hint with a seeded category', () => {
    const draft = buildFallbackDraft('A vintage Omega wristwatch in good condition', 2);
    expect(draft.category).toBe('Watches');
    expect(draft.title).toContain('Omega');
    expect(draft.keywords.length).toBeGreaterThan(0);
  });

  it('never invents an unknown category in the fallback', () => {
    expect(inferCategory('mystery box of stuff')).toBe('Collectibles');
    const draft = buildFallbackDraft('', 1);
    expect(draft.title).toBe('Auction item');
    expect(draft.description).toContain('1 photo');
  });
});
