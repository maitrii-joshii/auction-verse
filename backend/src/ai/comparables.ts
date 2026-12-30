import type { PrismaClient } from '@prisma/client';

/**
 * Price suggestion from sold-item comparables (§7.5, K9, OP-5):
 *  - same category, ordered by pg_trgm similarity to the draft title,
 *  - up to `k` rows; all available rows when fewer, though fewer than 1 means no suggestion,
 *  - suggestion = median sold price. For an even count: mean of the two middle values, rounded
 *    down to whole cents.
 *
 * The LLM never contributes to this number.
 */

export interface Comparable {
  id: number;
  title: string;
  category: string;
  soldPrice: number;
  similarity: number;
}

/** Median in integer cents, or null for an empty list. Even count rounds down (OP-5). */
export function medianCents(prices: readonly number[]): number | null {
  if (prices.length === 0) return null;
  const sorted = [...prices].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return Math.floor((sorted[mid - 1] + sorted[mid]) / 2);
}

export interface PriceSuggestion {
  /** Null when there are no comparables; the seller then enters the price. */
  startingPrice: number | null;
  comparables: Comparable[];
}

export function suggestStartingPrice(comparables: readonly Comparable[]): PriceSuggestion {
  return {
    startingPrice: medianCents(comparables.map((c) => c.soldPrice)),
    comparables: [...comparables],
  };
}

/** Trigram comparables within one category. Returns [] for an empty category (no suggestion). */
export async function findComparables(
  prisma: PrismaClient,
  category: string,
  query: string,
  k: number,
): Promise<Comparable[]> {
  const limit = Math.max(1, Math.floor(k));
  const trimmed = query.trim();

  if (trimmed === '') {
    // No query text: fall back to the most recent sales in the category.
    return prisma.$queryRaw<Comparable[]>`
      SELECT id, title, category, sold_price AS "soldPrice", 0::float8 AS similarity
      FROM sold_items
      WHERE category = ${category}
      ORDER BY sold_at DESC, id DESC
      LIMIT ${limit}`;
  }

  return prisma.$queryRaw<Comparable[]>`
    SELECT id, title, category, sold_price AS "soldPrice",
           similarity(title, ${trimmed})::float8 AS similarity
    FROM sold_items
    WHERE category = ${category}
    ORDER BY similarity DESC, sold_at DESC, id DESC
    LIMIT ${limit}`;
}
