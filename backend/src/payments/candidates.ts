/**
 * Next-highest-bidder candidate ranking (P6.3, §7.8). Pure and deterministic so the fallback order is
 * unit-tested without a database.
 *
 * Rules (EC-P6-02, EC-P6-03, EC-P6-07, EC-P6-10):
 *  - only distinct bidders, and only VALID bids;
 *  - a bidder's offer amount is their highest valid bid;
 *  - equal highest bids are ordered by who reached that amount first (lower `seq`);
 *  - the seller and any excluded bidder (for example the winner, or a suspended user) are skipped;
 *  - a bidder whose highest bid is below the reserve is not eligible.
 */

export interface ValidBid {
  bidderId: number;
  amount: number;
  seq: number;
}

export interface Candidate {
  bidderId: number;
  /** The bidder's highest valid bid, in cents. */
  amount: number;
  /** `seq` of the bid that reached that amount, used for the earliest tie-break. */
  seq: number;
  /** 1 = winner, 2 = next-highest bidder, ... */
  rank: number;
}

export interface RankOptions {
  /** The auction's seller; they can never be a candidate (OP-8). */
  sellerId: number;
  /** Bidders to skip: the winner (already rank 1) and suspended users (EC-P6-07). */
  excluded?: Iterable<number>;
  /** Reserve in cents; null means there is no reserve. */
  reservePrice: number | null;
}

/**
 * Distinct bidders ordered by highest valid bid (desc), then earliest `seq`, then `bidderId`, filtered
 * by the reserve and the excluded set. `rank` is assigned 1..N in that order.
 */
export function rankCandidates(bids: readonly ValidBid[], opts: RankOptions): Candidate[] {
  const excluded = new Set(opts.excluded ?? []);
  const highest = new Map<number, ValidBid>();
  for (const bid of bids) {
    if (bid.bidderId === opts.sellerId || excluded.has(bid.bidderId)) continue;
    const current = highest.get(bid.bidderId);
    if (
      !current ||
      bid.amount > current.amount ||
      (bid.amount === current.amount && bid.seq < current.seq)
    ) {
      highest.set(bid.bidderId, bid);
    }
  }

  const ranked = [...highest.values()]
    .filter((b) => opts.reservePrice === null || b.amount >= opts.reservePrice)
    .sort((a, b) => b.amount - a.amount || a.seq - b.seq || a.bidderId - b.bidderId);

  return ranked.map((b, index) => ({
    bidderId: b.bidderId,
    amount: b.amount,
    seq: b.seq,
    rank: index + 1,
  }));
}

/** The highest valid bid amount on an auction, or null when there are none (relisting suggestion). */
export function highestBid(bids: readonly ValidBid[]): number | null {
  let max: number | null = null;
  for (const bid of bids) {
    if (max === null || bid.amount > max) max = bid.amount;
  }
  return max;
}
