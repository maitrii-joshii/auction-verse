/**
 * Display-only formatting helpers. These convert server values into strings for the user; they never
 * derive prices, winners or deadlines (P4 evaluation: "thin client").
 */

/** Formats an integer amount in cents as a currency string, e.g. 123456 -> "$1,234.56". */
export function formatCents(cents: number | null | undefined): string {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) return '—';
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(Math.round(cents));
  const dollars = Math.floor(abs / 100);
  const remainder = abs % 100;
  const grouped = dollars.toLocaleString('en-US');
  return `${sign}$${grouped}.${String(remainder).padStart(2, '0')}`;
}

/** Parses a user-entered dollar string ("12.50") into integer cents, or null when invalid/<= 0. */
export function parseDollarsToCents(input: string): number | null {
  const trimmed = input.trim().replace(/^\$/, '');
  if (trimmed === '') return null;
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  const cents = Math.round(Number(trimmed) * 100);
  if (!Number.isSafeInteger(cents) || cents <= 0) return null;
  return cents;
}

/** Formats a remaining-milliseconds value as "MM:SS" (clamped at zero). Display only. */
export function formatRemaining(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/** Short local time label for a bid timestamp (ISO string). */
export function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('en-US', { hour12: false });
}
