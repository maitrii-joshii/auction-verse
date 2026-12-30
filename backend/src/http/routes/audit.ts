import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';
import { AppError } from '../errors';
import type { AuthMiddleware } from '../../auth/middleware';

/**
 * Test-only endpoint (§6.1, P2.8): the full bid log and the final state of an auction, used by the
 * load-test verifier. Only registered when ENABLE_TEST_ENDPOINTS=true, so with the flag off the
 * route does not exist (404, EC-P2-18). It exposes the reserve and real user ids, which is why it
 * is behind the flag and limited to the auction's seller or an admin.
 */
export function createAuditRouter(deps: { prisma: PrismaClient; auth: AuthMiddleware }): Router {
  const { prisma, auth } = deps;
  const router = Router();

  router.get('/auctions/:id/audit', auth.requireAuth, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new AppError(404, 'NOT_FOUND', 'Auction not found');

    const auction = await prisma.auction.findUnique({ where: { id } });
    const user = req.user!;
    if (!auction || (auction.sellerId !== user.id && user.role !== 'ADMIN')) {
      throw new AppError(404, 'NOT_FOUND', 'Auction not found');
    }

    const [bids, maxBids, receipts] = await Promise.all([
      prisma.bid.findMany({ where: { auctionId: id }, orderBy: { seq: 'asc' } }),
      prisma.maxBid.findMany({ where: { auctionId: id } }),
      prisma.bidReceipt.findMany({ where: { auctionId: id }, orderBy: { id: 'asc' } }),
    ]);
    res.json({
      auction,
      bids,
      maxBids,
      // Every request that got an ack, in commit order: accepted and rejected.
      receipts: receipts.map((r) => ({
        bidderId: r.bidderId,
        clientBidId: r.clientBidId,
        request: r.request,
        ack: r.ack,
      })),
    });
  });

  return router;
}
