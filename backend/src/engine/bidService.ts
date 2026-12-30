import { Prisma, type PrismaClient } from '@prisma/client';
import { inc } from '../domain';
import type { Logger } from '../logger';
import { bidTransaction, type BidRequest, type Committed } from './bidTx';
import type { Publisher } from './publisher';
import type { JobQueues } from './queues';
import type { AuctionUpdateEvent, BidAck, PublicBid } from './types';

export type { BidRequest } from './bidTx';

export interface BidServiceDeps {
  prisma: PrismaClient;
  publisher: Publisher;
  queues: JobQueues;
  logger: Logger;
  instanceId: string;
  snipeWindowMs: number;
  snipeMaxExtensions: number;
}

/**
 * The bid engine (§7.1, K2): `submit` runs the locked transaction (bidTx.ts) and, only after
 * COMMIT, broadcasts the update and enqueues follow-up jobs. Used for both manual bids and max
 * bids (P2.1, P2.2).
 */
export class BidService {
  constructor(private readonly deps: BidServiceDeps) {}

  async submit(req: BidRequest): Promise<BidAck> {
    const { prisma, instanceId, snipeWindowMs, snipeMaxExtensions } = this.deps;
    try {
      const result = await bidTransaction(
        prisma,
        { instanceId, snipeWindowMs, snipeMaxExtensions },
        req,
      );
      if (result.committed) await this.afterCommit(result.committed);
      return result.ack;
    } catch (err) {
      // Two identical requests racing on the receipt unique key: the winner's ack is the answer.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const stored = await prisma.bidReceipt.findUnique({
          where: {
            bidderId_clientBidId: { bidderId: req.bidderId, clientBidId: req.clientBidId },
          },
        });
        if (stored) return stored.ack as unknown as BidAck;
      }
      throw err;
    }
  }

  /** Post-commit side effects (§7.1): broadcast, reschedule close, placeholder AI jobs (P2.4). */
  private async afterCommit(c: Committed): Promise<void> {
    const { logger, queues, publisher } = this.deps;
    if (!c.versionBumped) return;

    try {
      publisher.auctionUpdate(await this.buildUpdate(c));
    } catch (err) {
      // The bid is durable; clients recover through the version gap / snapshot (EC-P2-15).
      logger.error({ err: (err as Error).message, auctionId: c.auctionId }, 'broadcast failed');
    }

    const jobs: Promise<void>[] = [];
    if (c.extended) jobs.push(queues.scheduleClose(c.auctionId, c.endsAtMs, c.serverNow));
    jobs.push(
      queues.enqueueAuctioneer({ auctionId: c.auctionId, version: c.version, type: 'BID' }),
    );
    const last = c.newBids[c.newBids.length - 1];
    if (last) jobs.push(queues.enqueueFraudBid(c.auctionId, c.actorId, last.seq));
    await Promise.all(jobs);
  }

  private async buildUpdate(c: Committed): Promise<AuctionUpdateEvent> {
    const ids = new Set<number>(c.newBids.map((b) => b.bidderId));
    if (c.leaderId !== null) ids.add(c.leaderId);
    const users = await this.deps.prisma.user.findMany({
      where: { id: { in: [...ids] } },
      select: { id: true, displayName: true },
    });
    const alias = new Map(users.map((u) => [u.id, u.displayName]));
    const newBids: PublicBid[] = c.newBids.map((b) => ({
      seq: b.seq,
      amount: b.amount,
      kind: b.kind,
      bidderAlias: alias.get(b.bidderId) ?? 'Unknown',
      at: new Date(b.atMs).toISOString(),
    }));
    return {
      auctionId: c.auctionId,
      status: 'LIVE',
      version: c.version,
      price: c.price,
      minNextBid: c.price + inc(c.price),
      leaderAlias: c.leaderId !== null ? (alias.get(c.leaderId) ?? null) : null,
      endsAt: new Date(c.endsAtMs).toISOString(),
      serverNow: c.serverNow,
      extensionCount: c.extensionCount,
      reserveMet: c.reserveMet,
      newBids,
    };
  }
}
