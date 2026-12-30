/**
 * Auctioneer output validator (§7.6, K8, P5.6): the LLM may only rephrase committed facts.
 *
 * Every number in the text must be an amount from the facts (in cents, or its dollar form), and only
 * the supplied bidder aliases may appear. Anything else (a hallucinated amount, an extra number, a
 * different bidder, HTML, an over-long sentence) rejects the text and the caller uses the template.
 */

export interface AnnouncementFacts {
  /** Committed integer cents the announcement may mention. */
  amounts: number[];
  /** Bidder aliases the announcement may mention. */
  aliases: string[];
  /** Defaults to 240 characters. */
  maxLength?: number;
}

export type AnnouncementValidation =
  | { ok: true }
  | { ok: false; reason: 'EMPTY' | 'TOO_LONG' | 'HTML' | 'UNKNOWN_AMOUNT' | 'UNKNOWN_ALIAS' };

const DEFAULT_MAX_LENGTH = 240;
const ALIAS_PATTERN = /\b(?:Bidder|Seller|Bot|Admin)[-\s]?\d+\b/gi;
const NUMBER_PATTERN = /(\$)?\s*(\d[\d,]*(?:\.\d+)?)/g;

function normalizeAlias(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '-');
}

/** Parses a money-ish token into candidate cent values, then checks it against the facts. */
function numberMatchesFacts(
  hasDollar: string | undefined,
  raw: string,
  amounts: number[],
): boolean {
  const normalized = raw.replace(/,/g, '');
  const value = Number(normalized);
  if (!Number.isFinite(value)) return false;

  const candidates = new Set<number>();
  if (normalized.includes('.') || hasDollar) {
    candidates.add(Math.round(value * 100));
  } else {
    candidates.add(value);
    candidates.add(value * 100);
  }
  return [...candidates].some((candidate) => amounts.includes(candidate));
}

export function validateAnnouncement(
  text: string,
  facts: AnnouncementFacts,
): AnnouncementValidation {
  const clean = text.trim();
  const maxLength = facts.maxLength ?? DEFAULT_MAX_LENGTH;
  if (clean === '') return { ok: false, reason: 'EMPTY' };
  if (clean.length > maxLength) return { ok: false, reason: 'TOO_LONG' };
  if (clean.includes('<') || clean.includes('>')) return { ok: false, reason: 'HTML' };

  // Alias check. The digits inside an alias ("Bidder-17") must not be read as an amount.
  const allowed = new Set(facts.aliases.map(normalizeAlias));
  for (const match of clean.matchAll(ALIAS_PATTERN)) {
    if (!allowed.has(normalizeAlias(match[0]))) return { ok: false, reason: 'UNKNOWN_ALIAS' };
  }
  const withoutAliases = clean.replace(ALIAS_PATTERN, ' ');

  const amounts = [...new Set(facts.amounts.filter((a) => Number.isSafeInteger(a) && a >= 0))];
  for (const match of withoutAliases.matchAll(NUMBER_PATTERN)) {
    if (!numberMatchesFacts(match[1], match[2], amounts)) {
      return { ok: false, reason: 'UNKNOWN_AMOUNT' };
    }
  }

  return { ok: true };
}
