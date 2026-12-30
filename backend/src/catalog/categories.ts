/**
 * The seeded categories (~8, PD7). This list is the single source of truth for:
 *  - the sold-items seed (backend/scripts/seed),
 *  - the AI listing assistant's vision prompt, which may only answer with one of these (P5, §7.5).
 */
export const SEEDED_CATEGORIES = [
  'Watches',
  'Electronics',
  'Art',
  'Jewelry',
  'Furniture',
  'Collectibles',
  'Musical Instruments',
  'Cameras',
] as const;

export type SeededCategory = (typeof SEEDED_CATEGORIES)[number];

export function isSeededCategory(value: string): value is SeededCategory {
  return (SEEDED_CATEGORIES as readonly string[]).includes(value);
}
