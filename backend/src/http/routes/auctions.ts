import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';
import { AppError } from '../errors';
import type { AuthMiddleware } from '../../auth/middleware';
import type { AuctionService } from '../../engine/auctionService';
import {
  auctionCreateSchema,
  auctionScheduleSchema,
  auctionUpdateSchema,
  bidsQuerySchema,
  listQuerySchema,
} from '../../engine/schemas';
import { dbNow, loadAuctionView, loadSnapshot } from '../../engine/snapshot';
import { toAuctionView, toPublicBid } from '../../engine/views';

const PEOPLE = {
  seller: { select: { displayName: true } },
  leader: { select: { displayName: true } },
  winner: { select: { displayName: true } },
} as const;

function parseId(raw: unknown): number {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) throw new AppError(404, 'NOT_FOUND', 'Auction not found');
  return id;
}

/**
 * Auction REST endpoints (§6.1, P2.5):
 *  - POST   /auctions                create (SELLER)
 *  - PATCH  /auctions/:id            edit while DRAFT / SCHEDULED
 *  - POST   /auctions/:id/schedule   start time + duration (past start rejected)
 *  - POST   /auctions/:id/cancel     DRAFT / SCHEDULED only
 *  - GET    /auctions?status=        live | upcoming
 *  - GET    /auctions/:id            snapshot (never contains the reserve amount)
 *  - GET    /auctions/:id/bids       bid history (aliases only)
 *  - GET    /seller/auctions         the seller's own listings (includes their reserve)
 *  - GET    /bidder/auctions         the bidder's own auctions (bid on / won)
 */
export function createAuctionsRouter(deps: {
  prisma: PrismaClient;
  auth: AuthMiddleware;
  service: AuctionService;
  maxExtensions: number;
}): Router {
  const { prisma, auth, service, maxExtensions } = deps;
  const router = Router();
  const seller = [auth.requireAuth, auth.requireRole('SELLER', 'ADMIN')];

  router.post('/auctions', ...seller, async (req, res) => {
    const input = auctionCreateSchema.parse(req.body);
    const created = await service.create(req.user!.id, input);
    res.status(201).json({ auction: created });
  });

  router.patch('/auctions/:id', ...seller, async (req, res) => {
    const input = auctionUpdateSchema.parse(req.body);
    res.json({ auction: await service.update(parseId(req.params.id), req.user!, input) });
  });

  router.post('/auctions/:id/schedule', ...seller, async (req, res) => {
    const input = auctionScheduleSchema.parse(req.body ?? {});
    const auction = await service.schedule(parseId(req.params.id), req.user!, {
      startsAt: input.startsAt ? new Date(input.startsAt) : undefined,
      durationSec: input.durationSec,
    });
    res.json({ auction });
  });

  router.post('/auctions/:id/cancel', ...seller, async (req, res) => {
    res.json({ auction: await service.cancel(parseId(req.params.id), req.user!) });
  });

  router.get('/seller/auctions', ...seller, async (req, res) => {
    const rows = await prisma.auction.findMany({
      where: { sellerId: req.user!.id },
      orderBy: { createdAt: 'desc' },
      include: PEOPLE,
    });
    const serverNow = await dbNow(prisma);
    res.json({
      auctions: rows.map((a) => ({
        ...toAuctionView(a, { maxExtensions, serverNow }),
        // The seller may see their own reserve; it is never shown to bidders.
        reservePrice: a.reservePrice,
        durationSec: a.durationSec,
      })),
    });
  });

  // A bidder's own history: every auction they placed a valid bid on, plus the items sold to them.
  // Only the requesting bidder's own highest bid is included; other bidders stay aliased (P4.7).
  router.get('/bidder/auctions', auth.requireAuth, auth.requireRole('BIDDER'), async (req, res) => {
    const userId = req.user!.id;
    const rows = await prisma.auction.findMany({
      where: {
        OR: [{ bids: { some: { bidderId: userId, status: 'VALID' } } }, { winnerId: userId }],
      },
      orderBy: { createdAt: 'desc' },
      include: PEOPLE,
    });
    const serverNow = await dbNow(prisma);
    const myBids = await prisma.bid.groupBy({
      by: ['auctionId'],
      where: { bidderId: userId, status: 'VALID' },
      _max: { amount: true },
    });
    const myHighest = new Map(myBids.map((b) => [b.auctionId, b._max.amount ?? null]));
    const auctions = rows.map((a) => ({
      ...toAuctionView(a, { maxExtensions, serverNow }),
      won: a.winnerId === userId && a.outcome === 'SOLD',
      myHighestBid: myHighest.get(a.id) ?? null,
    }));
    res.json({ auctions, won: auctions.filter((a) => a.won) });
  });

  router.get('/auctions', auth.requireAuth, async (req, res) => {
    const { status } = listQuerySchema.parse(req.query);
    const where =
      status === 'live' ? { status: 'LIVE' as const } : { status: 'SCHEDULED' as const };
    const rows = await prisma.auction.findMany({
      where,
      orderBy: status === 'live' ? { endsAt: 'asc' } : { startsAt: 'asc' },
      include: PEOPLE,
      take: 100,
    });
    const serverNow = await dbNow(prisma);
    res.json({
      auctions: rows.map((a) => toAuctionView(a, { maxExtensions, serverNow })),
      serverNow,
    });
  });

  router.get('/auctions/:id', auth.requireAuth, async (req, res) => {
    const id = parseId(req.params.id);
    const snapshot = await loadSnapshot(prisma, id, maxExtensions);
    if (!snapshot) throw new AppError(404, 'NOT_FOUND', 'Auction not found');
    await hideDraft(prisma, id, req.user!);
    res.json(snapshot);
  });

  router.get('/auctions/:id/bids', auth.requireAuth, async (req, res) => {
    const id = parseId(req.params.id);
    const { limit } = bidsQuerySchema.parse(req.query);
    const view = await loadAuctionView(prisma, id, maxExtensions);
    if (!view) throw new AppError(404, 'NOT_FOUND', 'Auction not found');
    await hideDraft(prisma, id, req.user!);
    const rows = await prisma.bid.findMany({
      where: { auctionId: id, status: 'VALID' },
      orderBy: { seq: 'desc' },
      take: limit,
      include: { bidder: { select: { displayName: true } } },
    });
    res.json({ bids: rows.reverse().map(toPublicBid), version: view.version });
  });

  return router;
}

/** DRAFT auctions are visible only to their seller (and admins). */
async function hideDraft(
  prisma: PrismaClient,
  id: number,
  user: { id: number; role: string },
): Promise<void> {
  const a = await prisma.auction.findUnique({
    where: { id },
    select: { status: true, sellerId: true },
  });
  if (a && a.status === 'DRAFT' && a.sellerId !== user.id && user.role !== 'ADMIN') {
    throw new AppError(404, 'NOT_FOUND', 'Auction not found');
  }
}
