import type { PrismaClient } from '@prisma/client';
import { AppError } from '../http/errors';
import type { Logger } from '../logger';
import { TX_OPTIONS } from '../engine/bidTx';
import type { Publisher } from '../engine/publisher';
import type { JobQueues } from '../engine/queues';
import { rebuildAuctionState } from '../engine/recompute';
import { loadAuctionView } from '../engine/snapshot';
import { toUpdateEvent } from '../engine/views';

export interface AdminServiceDeps {
  prisma: PrismaClient;
  queues: JobQueues;
  publisher: Publisher;
  logger: Logger;
  maxExtensions: number;
}

export interface AdminAlert {
  id: number;
  userId: number;
  userName: string;
  userStatus: 'ACTIVE' | 'SUSPENDED';
  auctionId: number | null;
  auctionTitle: string | null;
  auctionStatus: string | null;
  score: number;
  signals: unknown;
  explanation: string;
  status: string;
  createdAt: string;
  leadingBidId: number | null;
}

export interface CancelResult {
  changed: boolean;
  auctionId: number;
  bidId: number;
  version: number;
  price: number;
  leaderId: number | null;
}

const notFound = (what: string) => new AppError(404, 'NOT_FOUND', `${what} not found`);

/**
 * Admin actions (P5.9, §7.7):
 *  - cancel a bid on a LIVE auction only, then rebuild state from the remaining valid bids and
 *    active max bids under the row lock and broadcast (OP-9, OP-11);
 *  - suspend: deactivate max bids, recalculate every affected live auction, disconnect sockets;
 *  - reinstate: ACTIVE again, deactivated max bids stay off (OP-12);
 *  - dismiss a fraud alert.
 */
export class AdminService {
  constructor(private readonly deps: AdminServiceDeps) {}

  async cancelBid(bidId: number): Promise<CancelResult> {
    const result = await this.deps.prisma.$transaction(async (tx): Promise<CancelResult> => {
      const initial = await tx.bid.findUnique({ where: { id: bidId } });
      if (!initial) throw notFound('Bid');

      await tx.$queryRaw`SELECT id FROM auctions WHERE id = ${initial.auctionId} FOR UPDATE`;
      // Re-read after the lock so two concurrent cancels see each other's status change.
      const bid = await tx.bid.findUnique({ where: { id: bidId } });
      if (!bid) throw notFound('Bid');
      const auction = await tx.auction.findUnique({ where: { id: bid.auctionId } });
      if (!auction) throw notFound('Auction');
      if (auction.status !== 'LIVE') {
        // Bids cannot be cancelled after the auction ended (OP-11, EC-P5-25).
        throw new AppError(
          409,
          'BID_CANNOT_BE_CANCELLED',
          `Auction is ${auction.status}; bids can be cancelled only while LIVE`,
        );
      }
      if (bid.status === 'CANCELLED') {
        // Cancelling twice is a no-op (EC-P5-18): no version bump, no broadcast.
        return {
          changed: false,
          auctionId: auction.id,
          bidId: bid.id,
          version: auction.version,
          price: auction.currentPrice,
          leaderId: auction.leaderId,
        };
      }

      await tx.bid.update({ where: { id: bid.id }, data: { status: 'CANCELLED' } });
      const rebuilt = await rebuildAuctionState(tx, auction.id, auction.startingPrice);
      const version = auction.version + 1;
      await tx.auction.update({
        where: { id: auction.id },
        data: { currentPrice: rebuilt.currentPrice, leaderId: rebuilt.leaderId, version },
      });
      return {
        changed: true,
        auctionId: auction.id,
        bidId: bid.id,
        version,
        price: rebuilt.currentPrice,
        leaderId: rebuilt.leaderId,
      };
    }, TX_OPTIONS);

    if (result.changed) {
      await this.broadcast(result.auctionId);
      this.deps.publisher.bidCancelled({
        auctionId: result.auctionId,
        bidId: result.bidId,
        version: result.version,
        reason: 'ADMIN_CANCEL',
      });
      await this.deps.queues.enqueueAuctioneer({
        auctionId: result.auctionId,
        version: result.version,
        type: 'CORRECTION',
        price: result.price,
      });
      this.deps.logger.info(
        { auctionId: result.auctionId, bidId: result.bidId, version: result.version },
        'admin cancelled bid',
      );
    }
    return result;
  }

  async listAlerts(): Promise<AdminAlert[]> {
    const alerts = await this.deps.prisma.fraudAlert.findMany({
      where: { status: 'OPEN' },
      orderBy: [{ score: 'desc' }, { createdAt: 'desc' }],
      include: {
        user: { select: { displayName: true, status: true } },
        auction: { select: { title: true, status: true } },
      },
    });

    const auctionIds = alerts.map((a) => a.auctionId).filter((id): id is number => id !== null);
    const bids = auctionIds.length
      ? await this.deps.prisma.bid.findMany({
          where: { auctionId: { in: auctionIds }, status: 'VALID' },
          orderBy: { seq: 'desc' },
          select: { id: true, auctionId: true, bidderId: true },
        })
      : [];
    const latestBid = new Map<string, number>();
    for (const bid of bids) {
      const key = `${bid.auctionId}:${bid.bidderId}`;
      if (!latestBid.has(key)) latestBid.set(key, bid.id);
    }

    return alerts.map((a) => ({
      id: a.id,
      userId: a.userId,
      userName: a.user.displayName,
      userStatus: a.user.status,
      auctionId: a.auctionId,
      auctionTitle: a.auction?.title ?? null,
      auctionStatus: a.auction?.status ?? null,
      score: a.score,
      signals: a.signals,
      explanation: a.explanation,
      status: a.status,
      createdAt: a.createdAt.toISOString(),
      leadingBidId:
        a.auctionId !== null ? (latestBid.get(`${a.auctionId}:${a.userId}`) ?? null) : null,
    }));
  }

  async suspendUser(userId: number): Promise<{
    status: 'SUSPENDED';
    affectedAuctions: number[];
  }> {
    const affected = await this.deps.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
      const user = await tx.user.findUnique({ where: { id: userId } });
      if (!user) throw notFound('User');

      const [bidAuctions, leading, maxBidAuctions] = await Promise.all([
        tx.bid.findMany({
          where: { bidderId: userId, status: 'VALID', auction: { status: 'LIVE' } },
          distinct: ['auctionId'],
          select: { auctionId: true },
        }),
        tx.auction.findMany({
          where: { leaderId: userId, status: 'LIVE' },
          select: { id: true },
        }),
        tx.maxBid.findMany({
          where: { bidderId: userId, active: true, auction: { status: 'LIVE' } },
          distinct: ['auctionId'],
          select: { auctionId: true },
        }),
      ]);

      await tx.user.update({ where: { id: userId }, data: { status: 'SUSPENDED' } });
      // Max bids switched off by the suspension stay off after a reinstate (OP-12).
      await tx.maxBid.updateMany({ where: { bidderId: userId }, data: { active: false } });

      return [
        ...new Set<number>([
          ...bidAuctions.map((b) => b.auctionId),
          ...leading.map((a) => a.id),
          ...maxBidAuctions.map((m) => m.auctionId),
        ]),
      ];
    }, TX_OPTIONS);

    // Close the user's sockets on both API instances.
    this.deps.publisher.disconnectUser(userId);

    for (const auctionId of affected) {
      const changed = await this.recomputeLiveAuction(auctionId);
      if (!changed) continue;
      await this.broadcast(auctionId);
      this.deps.publisher.bidCancelled({
        auctionId,
        bidId: 0,
        version: changed.version,
        reason: 'ACCOUNT_SUSPENDED',
      });
      await this.deps.queues.enqueueAuctioneer({
        auctionId,
        version: changed.version,
        type: 'CORRECTION',
        price: changed.price,
      });
    }

    this.deps.logger.info({ userId, affected }, 'admin suspended user');
    return { status: 'SUSPENDED', affectedAuctions: affected };
  }

  async reinstateUser(userId: number): Promise<{ status: 'ACTIVE' }> {
    const updated = await this.deps.prisma.user.updateMany({
      where: { id: userId },
      data: { status: 'ACTIVE' },
    });
    if (updated.count === 0) throw notFound('User');
    this.deps.logger.info({ userId }, 'admin reinstated user');
    return { status: 'ACTIVE' };
  }

  async dismissAlert(alertId: number): Promise<{ id: number; status: 'DISMISSED' }> {
    const updated = await this.deps.prisma.fraudAlert.updateMany({
      where: { id: alertId, status: 'OPEN' },
      data: { status: 'DISMISSED' },
    });
    if (updated.count === 0) throw notFound('Open fraud alert');
    return { id: alertId, status: 'DISMISSED' };
  }

  private async recomputeLiveAuction(
    auctionId: number,
  ): Promise<{ version: number; price: number } | null> {
    return this.deps.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM auctions WHERE id = ${auctionId} FOR UPDATE`;
      const auction = await tx.auction.findUnique({ where: { id: auctionId } });
      if (!auction || auction.status !== 'LIVE') return null;

      const rebuilt = await rebuildAuctionState(tx, auctionId, auction.startingPrice);
      if (rebuilt.currentPrice === auction.currentPrice && rebuilt.leaderId === auction.leaderId) {
        return null;
      }
      const version = auction.version + 1;
      await tx.auction.update({
        where: { id: auctionId },
        data: { currentPrice: rebuilt.currentPrice, leaderId: rebuilt.leaderId, version },
      });
      return { version, price: rebuilt.currentPrice };
    }, TX_OPTIONS);
  }

  private async broadcast(auctionId: number): Promise<void> {
    try {
      const view = await loadAuctionView(this.deps.prisma, auctionId, this.deps.maxExtensions);
      if (view) this.deps.publisher.auctionUpdate(toUpdateEvent(view, []));
    } catch (err) {
      this.deps.logger.error({ err: (err as Error).message, auctionId }, 'admin broadcast failed');
    }
  }
}
