import type { PrismaClient } from '@prisma/client';
import { inc } from '../domain';
import { dbNow } from '../engine/snapshot';
import type { FraudFeatures } from './rules';

/** Collects the database features for R1–R5 for one (auction, user) pair (§7.7). */
export async function collectFraudFeatures(
  prisma: PrismaClient,
  auctionId: number,
  userId: number,
  nowMs?: number,
  windowMin = 5,
): Promise<FraudFeatures | null> {
  const auction = await prisma.auction.findUnique({
    where: { id: auctionId },
    include: {
      seller: { select: { id: true, signupIp: true, cardFingerprint: true } },
    },
  });
  const bidder = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, signupIp: true, cardFingerprint: true, createdAt: true },
  });
  if (!auction || !bidder) return null;

  const now = nowMs ?? (await dbNow(prisma));
  const [bids, participations, wins, sellerAuctionsTotal] = await Promise.all([
    prisma.bid.findMany({
      where: { auctionId, status: 'VALID' },
      orderBy: { seq: 'asc' },
      select: { bidderId: true, amount: true, createdAt: true },
    }),
    prisma.bid.findMany({
      where: {
        bidderId: userId,
        status: 'VALID',
        auction: { sellerId: auction.sellerId },
      },
      distinct: ['auctionId'],
      select: { auctionId: true },
    }),
    prisma.auction.count({
      where: { sellerId: auction.sellerId, winnerId: userId },
    }),
    prisma.auction.count({
      where: { sellerId: auction.sellerId, status: { not: 'CANCELLED' } },
    }),
  ]);

  let runningPrice = 0;
  let hasBids = false;
  let minIncrementBidCount = 0;
  let bidCount = 0;
  let highestBid: number | null = null;
  const delays: number[] = [];
  const userBidTimes: number[] = [];

  bids.forEach((bid, index) => {
    const expected = hasBids ? runningPrice + inc(runningPrice) : auction.startingPrice;
    const isMinimumIncrement = bid.amount === expected;

    if (bid.bidderId === userId) {
      bidCount++;
      if (isMinimumIncrement) minIncrementBidCount++;
      highestBid = highestBid === null ? bid.amount : Math.max(highestBid, bid.amount);
      userBidTimes.push(bid.createdAt.getTime());

      const previous = index > 0 ? bids[index - 1] : null;
      if (previous && previous.bidderId !== userId) {
        delays.push(Math.max(0, bid.createdAt.getTime() - previous.createdAt.getTime()));
      }
    }

    runningPrice = bid.amount;
    hasBids = true;
  });

  delays.sort((a, b) => a - b);
  const medianDelaySec =
    delays.length === 0
      ? null
      : delays.length % 2 === 1
        ? delays[Math.floor(delays.length / 2)] / 1000
        : (delays[delays.length / 2 - 1] + delays[delays.length / 2]) / 2000;

  const windowMs = windowMin * 60 * 1000;
  const bidsInWindowCount = userBidTimes.filter((t) => t >= now - windowMs && t <= now).length;
  const finalPrice =
    auction.finalPrice ??
    (auction.status === 'ENDED' ? auction.currentPrice : auction.currentPrice);

  return {
    sellerId: auction.sellerId,
    userId,
    sharesSignupIp:
      auction.seller.signupIp !== null &&
      bidder.signupIp !== null &&
      auction.seller.signupIp === bidder.signupIp,
    sharesCardFingerprint:
      auction.seller.cardFingerprint !== null &&
      bidder.cardFingerprint !== null &&
      auction.seller.cardFingerprint === bidder.cardFingerprint,
    sellerAuctionsParticipated: participations.length,
    sellerAuctionsTotal,
    winsFromSeller: wins,
    bidCount,
    minIncrementBidCount,
    minIncrementMedianDelaySec: medianDelaySec,
    highestBid,
    finalPrice: bids.length === 0 ? null : finalPrice,
    accountAgeMinutes: Math.max(0, (now - bidder.createdAt.getTime()) / 60_000),
    bidsInWindowCount,
  };
}
