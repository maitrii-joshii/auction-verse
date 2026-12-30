import type { SeededCategory } from '../../src/catalog/categories';

export interface Brand {
  name: string;
  /** Price multiplier for this brand, so similar titles have similar prices. */
  tier: number;
}

export interface CategorySpec {
  /** Base price in cents before the brand tier is applied. */
  baseCents: number;
  adjectives: string[];
  brands: Brand[];
  nouns: string[];
}

export const CATEGORY_SPECS: Record<SeededCategory, CategorySpec> = {
  Watches: {
    baseCents: 85_000,
    adjectives: [
      'Vintage',
      'Classic',
      'Automatic',
      'Limited Edition',
      'Stainless Steel',
      'Chronograph',
    ],
    brands: [
      { name: 'Omega', tier: 2.2 },
      { name: 'Seiko', tier: 0.6 },
      { name: 'Tissot', tier: 0.8 },
      { name: 'Rolex', tier: 6 },
      { name: 'Longines', tier: 1.4 },
      { name: 'Hamilton', tier: 0.9 },
    ],
    nouns: ['Wristwatch', 'Dive Watch', 'Pocket Watch', 'Dress Watch', 'Field Watch'],
  },
  Electronics: {
    baseCents: 32_000,
    adjectives: ['Refurbished', 'Boxed', 'Wireless', 'Pro', 'Compact', 'Retro'],
    brands: [
      { name: 'Sony', tier: 1.3 },
      { name: 'Apple', tier: 1.8 },
      { name: 'Bose', tier: 1.1 },
      { name: 'Samsung', tier: 1.0 },
      { name: 'Nintendo', tier: 0.9 },
      { name: 'Marshall', tier: 0.8 },
    ],
    nouns: ['Headphones', 'Tablet', 'Game Console', 'Bluetooth Speaker', 'Smartwatch'],
  },
  Art: {
    baseCents: 120_000,
    adjectives: ['Original', 'Framed', 'Signed', 'Abstract', 'Impressionist', 'Contemporary'],
    brands: [
      { name: 'Hudson River School', tier: 2.0 },
      { name: 'Bauhaus', tier: 1.6 },
      { name: 'Pop Art', tier: 1.8 },
      { name: 'Regional', tier: 0.5 },
      { name: 'Mid-Century', tier: 1.2 },
      { name: 'Folk', tier: 0.7 },
    ],
    nouns: ['Oil Painting', 'Watercolor', 'Lithograph', 'Charcoal Drawing', 'Bronze Sculpture'],
  },
  Jewelry: {
    baseCents: 60_000,
    adjectives: ['Antique', '14k Gold', 'Sterling Silver', 'Art Deco', 'Handmade', 'Estate'],
    brands: [
      { name: 'Tiffany', tier: 3.0 },
      { name: 'Cartier', tier: 4.0 },
      { name: 'Pandora', tier: 0.5 },
      { name: 'Mikimoto', tier: 2.4 },
      { name: 'Georg Jensen', tier: 1.5 },
      { name: 'Victorian', tier: 1.0 },
    ],
    nouns: ['Diamond Ring', 'Pearl Necklace', 'Gold Bracelet', 'Sapphire Pendant', 'Brooch'],
  },
  Furniture: {
    baseCents: 70_000,
    adjectives: ['Mid-Century', 'Solid Oak', 'Walnut', 'Restored', 'Upholstered', 'Industrial'],
    brands: [
      { name: 'Herman Miller', tier: 2.2 },
      { name: 'Eames', tier: 2.6 },
      { name: 'IKEA', tier: 0.3 },
      { name: 'Knoll', tier: 1.9 },
      { name: 'Danish', tier: 1.3 },
      { name: 'Shaker', tier: 1.0 },
    ],
    nouns: ['Armchair', 'Dining Table', 'Writing Desk', 'Bookcase', 'Sideboard'],
  },
  Collectibles: {
    baseCents: 18_000,
    adjectives: ['Rare', 'Sealed', 'First Edition', 'Graded', 'Vintage', 'Signed'],
    brands: [
      { name: 'Pokemon', tier: 2.5 },
      { name: 'Marvel', tier: 1.8 },
      { name: 'Star Wars', tier: 1.6 },
      { name: 'Lego', tier: 1.2 },
      { name: 'Hot Wheels', tier: 0.5 },
      { name: 'Topps', tier: 1.0 },
    ],
    nouns: ['Trading Card', 'Action Figure', 'Comic Book', 'Model Kit', 'Poster'],
  },
  'Musical Instruments': {
    baseCents: 75_000,
    adjectives: ['Vintage', 'Acoustic', 'Electric', 'Handcrafted', 'Student', 'Professional'],
    brands: [
      { name: 'Fender', tier: 1.8 },
      { name: 'Gibson', tier: 2.4 },
      { name: 'Yamaha', tier: 1.0 },
      { name: 'Martin', tier: 2.6 },
      { name: 'Roland', tier: 1.2 },
      { name: 'Ibanez', tier: 0.9 },
    ],
    nouns: ['Guitar', 'Synthesizer', 'Violin', 'Trumpet', 'Digital Piano'],
  },
  Cameras: {
    baseCents: 45_000,
    adjectives: ['Film', 'Mirrorless', 'Vintage', 'Medium Format', 'Rangefinder', 'Digital'],
    brands: [
      { name: 'Leica', tier: 4.0 },
      { name: 'Canon', tier: 1.0 },
      { name: 'Nikon', tier: 1.1 },
      { name: 'Hasselblad', tier: 3.2 },
      { name: 'Olympus', tier: 0.7 },
      { name: 'Fujifilm', tier: 1.3 },
    ],
    nouns: ['Camera Body', 'Lens', 'SLR Camera', 'Instant Camera', 'Camera Kit'],
  },
};
