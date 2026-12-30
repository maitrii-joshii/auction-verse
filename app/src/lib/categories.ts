/**
 * The seeded categories, mirroring backend/src/catalog/categories.ts (PD7). The app only needs the
 * names for the seller's category <select>; the backend validates the real value. Kept in sync
 * manually until an endpoint exposes the list (P5 uses the same list for the vision prompt).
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
