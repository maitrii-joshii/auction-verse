import type { PrismaClient } from '@prisma/client';
import { determineOutcome } from '../domain';
import type { Logger } from '../logger';
import { TX_OPTIONS, dbNowMs } from './bidTx';
import type { Publisher } from './publisher';
import type { JobQueues } from './queues';
import { dbNow, loadAuctionView } from './snapshot';
import type { AuctionEndedEvent } from './types';
import { toUpdateEvent } from './views';

export type StartResult =
  | { kind: 'started' }
  | { kind: 'noop' }
  /** The database clock says `starts_at` has not been reached yet. */
  | { kind: 'early'; startsAtMs: number };

export type CloseResult =
  | { kind: 'closed'; version: number }
  /** Already ended (or cancelled): nothing changed, follow-up jobs may still need enqueueing. */
  | { kind: 'already'; ended: boolean; version: number }
  /** `now < ends_at` (an extension happened, or timer jitter): `endsAtMs` is the current deadline. */
  | { kind: 'early'; endsAtMs: number };

export interface LifecycleDeps {
  prisma: PrismaClient;
  publisher: Publisher;
  queues: JobQueues;
  logger: Logger;
  maxExtensions: number;
}

/** Auction start / close, both idempotent under the auction row lock (§7.2, K5). */
export class Lifecycle {
  constructor(private readonly deps: LifecycleDeps) {}

  async startAuction(auctionId: number): Promise<StartResult> {
    const { prisma, queues, publisher, logger } = this.deps;
    let endsAtMs = 0;
    const result = await prisma.$transaction(async (tx): Promise<StartResult> => {
      await tx.$queryRaw`SELECT id FROM auctions WHERE id = ${auctionId} FOR UPDATE`;
      const a = await tx.auction.findUnique({ where: { id: auctionId } });
      if (!a || a.status !== 'SCHEDULED' || !a.startsAt || !a.endsAt) return { kind: 'noop' };
      const now = await dbNowMs(tx);
      if (now < a.startsAt.getTime()) return { kind: 'early', startsAtMs: a.startsAt.getTime() };
      await tx.auction.update({
        where: { id: auctionId },
        data: { status: 'LIVE', version: a.version + 1 },
      });
      endsAtMs = a.endsAt.getTime();
      return { kind: 'started' };
    }, TX_OPTIONS);

    if (result.kind === 'started') {
      await queues.scheduleClose(auctionId, endsAtMs, await dbNow(prisma));
      try {
        const view = await loadAuctionView(prisma, auctionId, this.deps.maxExtensions);
        if (view) publisher.auctionUpdate(toUpdateEvent(view, []));
      } catch (err) {
        logger.error({ err: (err as Error).message, auctionId }, 'start broadcast failed');
      }
      logger.info({ auctionId }, 'auction started');
    }
    return result;
  }

  async closeAuction(auctionId: number): Promise<CloseResult> {
    const { prisma, publisher, logger } = this.deps;
    const result = await prisma.$transaction(async (tx): Promise<CloseResult> => {
      await tx.$queryRaw`SELECT id FROM auctions WHERE id = ${auctionId} FOR UPDATE`;
      const a = await tx.auction.findUnique({ where: { id: auctionId } });
      if (!a) return { kind: 'already', ended: false, version: 0 };
      if (a.status !== 'LIVE') {
        return { kind: 'already', ended: a.status === 'ENDED', version: a.version };
      }
      const now = await dbNowMs(tx);
      if (a.endsAt && now < a.endsAt.getTime()) {
        return { kind: 'early', endsAtMs: a.endsAt.getTime() };
      }

      const bidCount = await tx.bid.count({ where: { auctionId, status: 'VALID' } });
      const outcome = determineOutcome(
        { bids: new Array(bidCount), leaderId: a.leaderId, currentPrice: a.currentPrice },
        a.reservePrice,
      );
      const version = a.version + 1;
      await tx.auction.update({
        where: { id: auctionId },
        data: {
          status: 'ENDED',
          outcome: outcome.status,
          winnerId: outcome.winnerId,
          finalPrice: outcome.finalPrice,
          version,
        },
      });
      return { kind: 'closed', version };
    }, TX_OPTIONS);

    if (result.kind === 'closed') {
      logger.info({ auctionId, version: result.version }, 'auction closed');
      try {
        const view = await loadAuctionView(prisma, auctionId, this.deps.maxExtensions);
        if (view && view.outcome) {
          const event: AuctionEndedEvent = {
            auctionId,
            version: view.version,
            outcome: view.outcome,
            finalPrice: view.finalPrice,
            winnerAlias: view.winnerAlias,
            serverNow: view.serverNow,
          };
          publisher.auctionEnded(event);
        }
      } catch (err) {
        logger.error({ err: (err as Error).message, auctionId }, 'ended broadcast failed');
      }
    }
    if (result.kind === 'closed' || (result.kind === 'already' && result.ended)) {
      await this.enqueueFollowUps(auctionId, result.version);
    }
    return result;
  }

  /** Deterministic job IDs make this safe to repeat (EC-P2-05). Payment/relist jobs come in P6. */
  async enqueueFollowUps(auctionId: number, version: number): Promise<void> {
    await Promise.all([
      this.deps.queues.enqueueAuctioneer({ auctionId, version, type: 'ENDED' }),
      this.deps.queues.enqueueFraudClose(auctionId),
    ]);
  }

  /**
   * Re-creates start jobs for SCHEDULED auctions and close jobs for LIVE auctions (§9, OP-2).
   * Run on worker startup and every RECONCILE_INTERVAL_SEC; deterministic IDs prevent duplicates.
   */
  async reconcile(): Promise<{ scheduled: number; live: number }> {
    const { prisma, queues } = this.deps;
    const now = await dbNow(prisma);
    const live = await prisma.auction.findMany({
      where: { status: 'LIVE', endsAt: { not: null } },
      select: { id: true, endsAt: true },
    });
    const scheduled = await prisma.auction.findMany({
      where: { status: 'SCHEDULED', startsAt: { not: null } },
      select: { id: true, startsAt: true },
    });
    await Promise.all([
      ...live.map((a) => queues.scheduleClose(a.id, a.endsAt!.getTime(), now)),
      ...scheduled.map((a) => queues.scheduleStart(a.id, a.startsAt!.getTime(), now)),
    ]);
    return { scheduled: scheduled.length, live: live.length };
  }
}
