import type { RelistSuggestion } from '../engine/jobs';

/**
 * Relisting suggestion for an unsold auction (P6.4, §7.8, EV-P6-17). Pure: the worker computes the
 * inputs (highest bid received, comparables median) and this rule combines them deterministically.
 *
 *  - new suggested start price: with both inputs, the mean of the two rounded down to whole cents;
 *    with only one, that value; with neither, null (the seller enters the price);
 *  - reserve hint: the comparables median when available, otherwise null.
 */
export function relistSuggestion(input: {
  highestBid: number | null;
  comparablesMedian: number | null;
}): RelistSuggestion {
  const { highestBid, comparablesMedian } = input;
  let startPrice: number | null;
  if (highestBid !== null && comparablesMedian !== null) {
    startPrice = Math.floor((highestBid + comparablesMedian) / 2);
  } else {
    startPrice = highestBid ?? comparablesMedian;
  }
  return {
    startPrice,
    reserveHint: comparablesMedian,
    highestBid,
  };
}
