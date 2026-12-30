import type { AuctioneerType } from '../engine/jobs';

/** Deterministic announcements used without an LLM key, on timeout, or when validation fails. */

export interface TemplateFacts {
  type: AuctioneerType;
  /** Current/final price in integer cents; null when there are no bids. */
  amount: number | null;
  alias: string | null;
  outcome?: 'SOLD' | 'RESERVE_NOT_MET' | 'NO_BIDS' | null;
}

export function formatCents(cents: number): string {
  const dollars = (cents / 100).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `$${dollars}`;
}

export function templateAnnouncement(facts: TemplateFacts): string {
  const money = facts.amount === null ? null : formatCents(facts.amount);

  switch (facts.type) {
    case 'BID':
      return money === null
        ? 'A new bid was accepted.'
        : `New high bid: ${money}${facts.alias ? ` by ${facts.alias}` : ''}`;
    case 'GOING_ONCE':
      return money === null ? 'Going once.' : `Going once at ${money}.`;
    case 'GOING_TWICE':
      return money === null ? 'Going twice.' : `Going twice at ${money}.`;
    case 'CORRECTION':
      return money === null
        ? 'A bid was withdrawn. There are no bids.'
        : `A bid was withdrawn. Current price: ${money}.`;
    case 'ENDED':
      if (facts.outcome === 'NO_BIDS') return 'Auction ended with no bids.';
      if (facts.outcome === 'RESERVE_NOT_MET') {
        return 'Auction ended. The reserve was not met.';
      }
      return money === null ? 'Sold!' : `Sold! ${money}${facts.alias ? ` to ${facts.alias}` : ''}.`;
    default:
      return 'Auction update.';
  }
}
