import { describe, expect, it } from 'vitest';
import { SEEDED_CATEGORIES } from './categories';
import { generateSoldItems, ITEMS_PER_CATEGORY } from '../../scripts/seed/catalog';
import { botEmail, generateBotUsers, BOT_COUNT } from '../../scripts/seed/users';
import { DEMO_AUCTIONS } from '../../scripts/seed/demoAuctions';

describe('seed: sold items', () => {
  const items = generateSoldItems();

  it('creates about 200 items across 8 categories', () => {
    expect(SEEDED_CATEGORIES).toHaveLength(8);
    expect(items).toHaveLength(8 * ITEMS_PER_CATEGORY);
    expect(items).toHaveLength(200);
    expect(new Set(items.map((i) => i.category))).toEqual(new Set(SEEDED_CATEGORIES));
  });

  it('is deterministic (EC-P0-04): same seed gives identical data', () => {
    expect(generateSoldItems()).toEqual(items);
  });

  it('differs for a different seed', () => {
    expect(generateSoldItems('another-seed').map((i) => i.title)).not.toEqual(
      items.map((i) => i.title),
    );
  });

  it('has unique titles within a category (needed for idempotent re-seeding)', () => {
    const keys = items.map((i) => `${i.category}|${i.title}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('uses positive integer cents', () => {
    for (const item of items) {
      expect(Number.isInteger(item.soldPrice)).toBe(true);
      expect(item.soldPrice).toBeGreaterThan(0);
    }
  });
});

describe('seed: users and demo auctions', () => {
  it('creates 200 unique bot users', () => {
    const bots = generateBotUsers();
    expect(bots).toHaveLength(BOT_COUNT);
    expect(new Set(bots.map((b) => b.email)).size).toBe(BOT_COUNT);
    expect(new Set(bots.map((b) => b.signupIp)).size).toBe(BOT_COUNT);
    expect(bots[0].email).toBe(botEmail(1));
    expect(bots.every((b) => b.role === 'BIDDER')).toBe(true);
  });

  it('defines 3 demo auctions with valid categories and prices', () => {
    expect(DEMO_AUCTIONS).toHaveLength(3);
    for (const a of DEMO_AUCTIONS) {
      expect(SEEDED_CATEGORIES).toContain(a.category);
      expect(a.durationSec).toBeGreaterThan(0);
      if (a.reservePrice !== null) expect(a.reservePrice).toBeGreaterThanOrEqual(a.startingPrice);
    }
  });
});
