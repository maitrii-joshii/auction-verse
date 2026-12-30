import type { RelistSuggestion } from './contract';

/**
 * Post-auction email templates (P6.4, §7.8). Pure functions: the automation service reads the facts
 * from PostgreSQL (and, for relisting, the suggestion computed by the worker) and renders them here.
 * All interpolated text is HTML-escaped, so an auction title can never inject markup (§10).
 */

export interface EmailContent {
  subject: string;
  text: string;
  html: string;
}

/** Cents → `$1,234.56`. */
export function formatCents(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const dollars = Math.floor(abs / 100).toLocaleString('en-US');
  const rest = String(abs % 100).padStart(2, '0');
  return `${sign}$${dollars}.${rest}`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function wrap(title: string, lines: string[]): string {
  const body = lines.map((l) => `<p>${l}</p>`).join('\n');
  return `<!doctype html><html><body><h2>${escapeHtml(title)}</h2>${body}</body></html>`;
}

export interface WinnerData {
  auctionTitle: string;
  winnerName: string;
  amount: number;
}

export function winnerEmail(data: WinnerData): EmailContent {
  const amount = formatCents(data.amount);
  return {
    subject: `You won: ${data.auctionTitle}`,
    text: `Congratulations ${data.winnerName}! You won "${data.auctionTitle}" for ${amount}. Your card has been charged.`,
    html: wrap('You won an auction!', [
      `Congratulations <strong>${escapeHtml(data.winnerName)}</strong>!`,
      `You won <strong>${escapeHtml(data.auctionTitle)}</strong> for <strong>${escapeHtml(amount)}</strong>.`,
      'Your saved card has been charged successfully.',
    ]),
  };
}

export interface InvoiceData {
  auctionTitle: string;
  winnerName: string;
  amount: number;
  platformFeeCents: number;
  reference: string;
}

export function invoiceEmail(data: InvoiceData): EmailContent {
  const subtotal = formatCents(data.amount);
  const fee = formatCents(data.platformFeeCents);
  const total = formatCents(data.amount + data.platformFeeCents);
  return {
    subject: `Invoice ${data.reference} for ${data.auctionTitle}`,
    text: [
      `Invoice ${data.reference}`,
      `Item: ${data.auctionTitle}`,
      `Bidder: ${data.winnerName}`,
      `Subtotal: ${subtotal}`,
      `Platform fee: ${fee}`,
      `Total charged: ${total}`,
    ].join('\n'),
    html: wrap(`Invoice ${escapeHtml(data.reference)}`, [
      `Item: <strong>${escapeHtml(data.auctionTitle)}</strong>`,
      `Subtotal: ${escapeHtml(subtotal)}`,
      `Platform fee: ${escapeHtml(fee)}`,
      `Total charged: <strong>${escapeHtml(total)}</strong>`,
    ]),
  };
}

export interface PayoutData {
  auctionTitle: string;
  sellerName: string;
  salePrice: number;
  platformFeeCents: number;
  winnerName: string;
}

export function payoutEmail(data: PayoutData): EmailContent {
  const sale = formatCents(data.salePrice);
  const fee = formatCents(data.platformFeeCents);
  const payout = formatCents(data.salePrice - data.platformFeeCents);
  return {
    subject: `Payout summary: ${data.auctionTitle}`,
    text: [
      `Hello ${data.sellerName},`,
      `"${data.auctionTitle}" sold to ${data.winnerName} for ${sale}.`,
      `Platform fee: ${fee}. Your payout: ${payout}.`,
    ].join('\n'),
    html: wrap('Payout summary', [
      `Hello ${escapeHtml(data.sellerName)},`,
      `<strong>${escapeHtml(data.auctionTitle)}</strong> sold to ${escapeHtml(data.winnerName)} for ${escapeHtml(sale)}.`,
      `Platform fee: ${escapeHtml(fee)}.`,
      `Your payout: <strong>${escapeHtml(payout)}</strong>.`,
    ]),
  };
}

export interface OfferData {
  auctionTitle: string;
  bidderName: string;
  amount: number;
  /** ISO timestamp the offer expires, or null. */
  expiresAt: string | null;
}

export function offerEmail(data: OfferData): EmailContent {
  const amount = formatCents(data.amount);
  const deadline = data.expiresAt ? new Date(data.expiresAt).toLocaleString('en-US') : null;
  return {
    subject: `You are next in line: ${data.auctionTitle}`,
    text: [
      `Hi ${data.bidderName},`,
      `The winner's payment for "${data.auctionTitle}" did not go through.`,
      `You can buy it for ${amount} (your highest bid).`,
      deadline
        ? `Open your wallet and accept it before ${deadline}.`
        : 'Open your wallet to accept it.',
    ].join('\n'),
    html: wrap('You are next in line', [
      `Hi <strong>${escapeHtml(data.bidderName)}</strong>,`,
      `The winner's payment for <strong>${escapeHtml(data.auctionTitle)}</strong> did not go through.`,
      `You can buy it for <strong>${escapeHtml(amount)}</strong> (your highest bid).`,
      deadline
        ? `Open your wallet and accept it before <strong>${escapeHtml(deadline)}</strong>.`
        : 'Open your wallet to accept it.',
    ]),
  };
}

export interface RelistData {
  auctionTitle: string;
  suggestion: RelistSuggestion;
}

export function relistEmail(data: RelistData): EmailContent {
  const { startPrice, reserveHint, highestBid } = data.suggestion;
  const lines: string[] = [`"${data.auctionTitle}" did not sell.`];
  if (highestBid !== null) lines.push(`The highest bid received was ${formatCents(highestBid)}.`);
  if (startPrice !== null) {
    lines.push(`Suggested new starting price: ${formatCents(startPrice)}.`);
  } else {
    lines.push('No price suggestion is available; please set a starting price yourself.');
  }
  if (reserveHint !== null) {
    lines.push(`Suggested reserve (comparables median): ${formatCents(reserveHint)}.`);
  }
  lines.push('Consider relisting the item with these values.');

  const htmlLines = [
    `<strong>${escapeHtml(data.auctionTitle)}</strong> did not sell.`,
    ...(highestBid !== null ? [`Highest bid received: ${escapeHtml(formatCents(highestBid))}.`] : []),
    ...(startPrice !== null
      ? [`Suggested new starting price: <strong>${escapeHtml(formatCents(startPrice))}</strong>.`]
      : ['No price suggestion is available; please set a starting price yourself.']),
    ...(reserveHint !== null
      ? [`Suggested reserve (comparables median): ${escapeHtml(formatCents(reserveHint))}.`]
      : []),
    'Consider relisting the item with these values.',
  ];
  return {
    subject: `Relisting suggestion: ${data.auctionTitle}`,
    text: lines.join('\n'),
    html: wrap('Relisting suggestion', htmlLines),
  };
}
