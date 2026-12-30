import type { PrismaClient } from '@prisma/client';
import type { EmailJob } from './contract';
import {
  invoiceEmail,
  offerEmail,
  payoutEmail,
  relistEmail,
  winnerEmail,
  type EmailContent,
} from './templates';

/**
 * Turns an email job into a rendered message by reading the committed facts from PostgreSQL (P6.4).
 * Returns null when the referenced data is missing, so a stale job is a no-op instead of an error.
 */

export interface RenderedEmail {
  to: string;
  content: EmailContent;
}

export interface RenderOptions {
  /** Platform fee in cents, subtracted from the seller payout (default 0). */
  platformFeeCents: number;
}

export async function renderEmail(
  prisma: PrismaClient,
  job: EmailJob,
  opts: RenderOptions,
): Promise<RenderedEmail | null> {
  const auction = await prisma.auction.findUnique({
    where: { id: job.auctionId },
    include: {
      seller: { select: { email: true, displayName: true } },
      winner: { select: { email: true, displayName: true } },
    },
  });
  if (!auction) return null;

  if (job.kind === 'RELIST') {
    if (!job.suggestion) return null;
    return {
      to: auction.seller.email,
      content: relistEmail({ auctionTitle: auction.title, suggestion: job.suggestion }),
    };
  }

  const attempt = job.attemptId
    ? await prisma.paymentAttempt.findUnique({
        where: { id: job.attemptId },
        include: { bidder: { select: { email: true, displayName: true } } },
      })
    : null;
  if (!attempt) return null;

  const reference = `INV-${auction.id}-${attempt.id}`;

  switch (job.kind) {
    case 'WINNER':
      return {
        to: attempt.bidder.email,
        content: winnerEmail({
          auctionTitle: auction.title,
          winnerName: attempt.bidder.displayName,
          amount: attempt.amount,
        }),
      };
    case 'INVOICE':
      return {
        to: attempt.bidder.email,
        content: invoiceEmail({
          auctionTitle: auction.title,
          winnerName: attempt.bidder.displayName,
          amount: attempt.amount,
          platformFeeCents: opts.platformFeeCents,
          reference,
        }),
      };
    case 'PAYOUT':
      return {
        to: auction.seller.email,
        content: payoutEmail({
          auctionTitle: auction.title,
          sellerName: auction.seller.displayName,
          salePrice: attempt.amount,
          platformFeeCents: opts.platformFeeCents,
          winnerName: attempt.bidder.displayName,
        }),
      };
    case 'OFFER':
      return {
        to: attempt.bidder.email,
        content: offerEmail({
          auctionTitle: auction.title,
          bidderName: attempt.bidder.displayName,
          amount: attempt.amount,
          expiresAt: attempt.offerExpiresAt?.toISOString() ?? null,
        }),
      };
  }
}
