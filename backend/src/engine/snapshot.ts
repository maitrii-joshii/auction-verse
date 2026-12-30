import type { PrismaClient } from '@prisma/client';
import type { AuctionSnapshot } from './types';
import { toAuctionView, toPublicBid } from './views';

const PEOPLE = {
  seller: { select: { displayName: true } },
  leader: { select: { displayName: true } },
  winner: { select: { displayName: true } },
} as const;

/** Reads the database clock (epoch ms) outside a transaction. */
export async function dbNow(prisma: PrismaClient): Promise<number> {
  const rows = await prisma.$queryRaw<{ now_ms: bigint }[]>`
    SELECT floor(extract(epoch from clock_timestamp()) * 1000)::bigint AS now_ms`;
  return Number(rows[0].now_ms);
}

export async function loadAuctionView(
  prisma: PrismaClient,
  auctionId: number,
  maxExtensions: number,
) {
  const auction = await prisma.auction.findUnique({
    where: { id: auctionId },
    include: PEOPLE,
  });
  if (!auction) return null;
  return toAuctionView(auction, { maxExtensions, serverNow: await dbNow(prisma) });
}

/**
 * Snapshot read straight from PostgreSQL (§9): public auction state plus the latest bids.
 * `serverNow` comes from the database clock. The reserve amount is not included (EC-P2-19).
 */
export async function loadSnapshot(
  prisma: PrismaClient,
  auctionId: number,
  maxExtensions: number,
  bidLimit = 100,
): Promise<AuctionSnapshot | null> {
  const auction = await loadAuctionView(prisma, auctionId, maxExtensions);
  if (!auction) return null;
  const rows = await prisma.bid.findMany({
    where: { auctionId, status: 'VALID' },
    orderBy: { seq: 'desc' },
    take: bidLimit,
    include: { bidder: { select: { displayName: true } } },
  });
  return { auction, bids: rows.reverse().map(toPublicBid) };
}
