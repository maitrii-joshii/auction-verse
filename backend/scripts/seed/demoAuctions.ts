import type { SeededCategory } from '../../src/catalog/categories';

/**
 * Three demo auctions with short durations (PD7, T-2).
 *
 * They are created as DRAFT on purpose: `starts_at`/`ends_at` are absolute times, and a time fixed
 * at seed time would already be in the past when someone starts the demo later. A seller (or the
 * schedule endpoint added in P2) starts them, so each demo run begins with a fresh countdown.
 */

export interface DemoAuctionSeed {
  sellerEmail: string;
  title: string;
  description: string;
  category: SeededCategory;
  /** Integer cents. */
  startingPrice: number;
  /** Integer cents; hidden from bidders. */
  reservePrice: number | null;
  durationSec: number;
}

export const DEMO_AUCTIONS: DemoAuctionSeed[] = [
  {
    sellerEmail: 'seller1@auctionverse.test',
    title: 'Vintage Omega Automatic Wristwatch',
    description: 'Automatic wristwatch in working order, recently serviced, original strap.',
    category: 'Watches',
    startingPrice: 20_000,
    reservePrice: 45_000,
    durationSec: 120,
  },
  {
    sellerEmail: 'seller1@auctionverse.test',
    title: 'Signed Contemporary Oil Painting',
    description: 'Framed original oil painting, signed on the reverse, 60 x 80 cm.',
    category: 'Art',
    startingPrice: 5_000,
    reservePrice: null,
    durationSec: 180,
  },
  {
    sellerEmail: 'seller2@auctionverse.test',
    title: 'Vintage Fender Electric Guitar',
    description: 'Electric guitar with hard case, minor wear, plays well.',
    category: 'Musical Instruments',
    startingPrice: 15_000,
    reservePrice: 60_000,
    durationSec: 300,
  },
];
