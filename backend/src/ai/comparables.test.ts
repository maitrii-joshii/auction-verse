import { describe, expect, it } from 'vitest';
import { medianCents, suggestStartingPrice, type Comparable } from './comparables';

const comp = (soldPrice: number, id = soldPrice): Comparable => ({
  id,
  title: `item ${id}`,
  category: 'Watches',
  soldPrice,
  similarity: 0.5,
});

describe('comparables price suggestion (P5.3, EV-P5-06, OP-5)', () => {
  it('returns no suggestion for an empty list', () => {
    expect(medianCents([])).toBeNull();
    expect(suggestStartingPrice([])).toEqual({ startingPrice: null, comparables: [] });
  });

  it('uses the single value for one comparable', () => {
    expect(medianCents([12_345])).toBe(12_345);
  });

  it('takes the middle value for an odd count', () => {
    expect(medianCents([100, 300, 200])).toBe(200);
  });

  it('averages the two middle values and rounds down for an even count', () => {
    expect(medianCents([100, 201])).toBe(150); // 150.5 -> floor
    expect(medianCents([100, 200, 300, 401])).toBe(250); // (200+300)/2
  });

  it('uses all found comparables (1..k) and returns them with the suggestion', () => {
    const comparables = [comp(100), comp(200), comp(300), comp(400)];
    const result = suggestStartingPrice(comparables);
    expect(result.startingPrice).toBe(250);
    expect(result.comparables).toHaveLength(4);
  });
});
