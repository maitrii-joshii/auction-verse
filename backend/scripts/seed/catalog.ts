import { SEEDED_CATEGORIES, type SeededCategory } from '../../src/catalog/categories';
import { CATEGORY_SPECS } from './catalogSpecs';
import { createRng } from './rng';

/**
 * Generator for the seeded sold-items dataset (P2-2, PD7): ITEMS_PER_CATEGORY x 8 categories = 200.
 * Prices are integer cents. Price = category base x brand tier x small random spread, so the
 * comparables median (P5) is meaningful: similar titles have similar prices.
 */

export const ITEMS_PER_CATEGORY = 25;
export const CATALOG_SEED = 'auctionverse-sold-items-v1';

export interface SoldItemSeed {
  /** 1-based position in the generated list (stable across runs). Not written to the database. */
  id: number;
  /** Unique within a category; the seed inserts only (category, title) pairs that are missing (EC-P0-03). */
  title: string;
  description: string;
  category: SeededCategory;
  /** Integer cents. */
  soldPrice: number;
  soldAt: Date;
}

// Fixed reference date (not "now"), so the data is identical on every run.
const BASE_SOLD_AT_MS = Date.UTC(2025, 0, 1);
const DAY_MS = 24 * 60 * 60 * 1000;

/** Deterministic: the same arguments always give the same items, in the same order. */
export function generateSoldItems(
  seed: string = CATALOG_SEED,
  perCategory: number = ITEMS_PER_CATEGORY,
): SoldItemSeed[] {
  const rng = createRng(seed);
  const items: SoldItemSeed[] = [];
  let id = 1;

  for (const category of SEEDED_CATEGORIES) {
    const spec = CATEGORY_SPECS[category];
    const usedTitles = new Set<string>();

    for (let n = 0; n < perCategory; n++) {
      let adjective = rng.pick(spec.adjectives);
      let brand = rng.pick(spec.brands);
      let noun = rng.pick(spec.nouns);
      let title = `${adjective} ${brand.name} ${noun}`;
      // The space of combinations is larger than perCategory; retry until the title is unique.
      for (let attempt = 0; usedTitles.has(title) && attempt < 500; attempt++) {
        adjective = rng.pick(spec.adjectives);
        brand = rng.pick(spec.brands);
        noun = rng.pick(spec.nouns);
        title = `${adjective} ${brand.name} ${noun}`;
      }
      usedTitles.add(title);

      const spread = 0.8 + rng.next() * 0.4; // 0.8 .. 1.2
      // Round to whole $5 steps, then convert to cents.
      const dollars = Math.max(5, Math.round((spec.baseCents * brand.tier * spread) / 100 / 5) * 5);
      const soldAt = new Date(BASE_SOLD_AT_MS - rng.int(1, 365) * DAY_MS + rng.int(0, DAY_MS - 1));

      items.push({
        id: id++,
        title,
        description: `${adjective} ${noun.toLowerCase()} by ${brand.name}. Sold at auction in good, working condition with minor signs of age.`,
        category,
        soldPrice: dollars * 100,
        soldAt,
      });
    }
  }
  return items;
}
