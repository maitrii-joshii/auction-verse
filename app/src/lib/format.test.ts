import { describe, expect, it } from 'vitest';
import { formatCents, formatRemaining, parseDollarsToCents } from './format';

describe('formatCents (display only)', () => {
  it('renders integer cents as a grouped dollar string', () => {
    expect(formatCents(0)).toBe('$0.00');
    expect(formatCents(100)).toBe('$1.00');
    expect(formatCents(123_456)).toBe('$1,234.56');
    expect(formatCents(45_000)).toBe('$450.00');
  });

  it('renders a placeholder for a missing deadline-style value', () => {
    expect(formatCents(null)).toBe('—');
    expect(formatCents(undefined)).toBe('—');
  });
});

describe('parseDollarsToCents (user input for bids)', () => {
  it('parses plain and decimal dollar amounts', () => {
    expect(parseDollarsToCents('150')).toBe(15_000);
    expect(parseDollarsToCents('149.50')).toBe(14_950);
    expect(parseDollarsToCents('$99')).toBe(9_900);
  });

  it('rejects zero, negative, malformed or over-precise input', () => {
    expect(parseDollarsToCents('0')).toBeNull();
    expect(parseDollarsToCents('-5')).toBeNull();
    expect(parseDollarsToCents('abc')).toBeNull();
    expect(parseDollarsToCents('1.234')).toBeNull();
    expect(parseDollarsToCents('')).toBeNull();
  });
});

describe('formatRemaining', () => {
  it('formats milliseconds as MM:SS and clamps at zero', () => {
    expect(formatRemaining(60_000)).toBe('01:00');
    expect(formatRemaining(9_400)).toBe('00:09');
    expect(formatRemaining(-500)).toBe('00:00');
  });
});
