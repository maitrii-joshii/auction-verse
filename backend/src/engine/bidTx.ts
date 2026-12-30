import type { Prisma, PrismaClient } from '@prisma/client';
import { decideBid, type Decision, type NewBidRow } from './decision';
import type { BidAck } from './types';
import { reserveMet } from './views';

export interface BidRequest {
  auctionId: number;
  bidderId: number;
  kind: 'MANUAL' | 'MAX';
  /** Bid amount (MANUAL) or ceiling (MAX), integer cents. */
  amount: number;
  clientBidId: string;
}

/** Everything needed for post-commit side effects of one accepted request. */
export interface Committed {
  auctionId: number;
  actorId: number;
  version: number;
  versionBumped: boolean;
  price: number;
  leaderId: number | null;
  endsAtMs: number;
  extended: boolean;
  extensionCount: number;
  reserveMet: boolean | null;
  newBids: Array<NewBidRow & { atMs: number }>;
  serverNow: number;
}

export interface TxResult {
  ack: BidAck;
  /** Set only when this call really committed a new decision (not a replay or a rejection). */
  committed?: Committed;
}

export interface TxConfig {
  instanceId: string;
  snipeWindowMs: number;
  snipeMaxExtensions: number;
  /** When true, a bidder without a saved card is rejected (P6.2). */
  paymentsEnabled: boolean;
}

// Under load many transactions wait for a pooled connection and for the row lock; the Prisma
// defaults (2 s / 5 s) would fail bids that are merely queued (EC-P2-21).
export const TX_OPTIONS = { maxWait: 20_000, timeout: 20_000 } as const;

async function storeReceipt(
  tx: Prisma.TransactionClient,
  req: BidRequest,
  request: Prisma.InputJsonValue,
  ack: BidAck,
): Promise<void> {
  await tx.bidReceipt.create({
    data: {
      auctionId: req.auctionId,
      bidderId: req.bidderId,
      clientBidId: req.clientBidId,
      request,
      ack: ack as unknown as Prisma.InputJsonValue,
    },
  });
}

/** Reads the database clock (epoch ms). Must be called after the row lock is held. */
export async function dbNowMs(tx: Prisma.TransactionClient): Promise<number> {
  const rows = await tx.$queryRaw<{ now_ms: bigint }[]>`
    SELECT floor(extract(epoch from clock_timestamp()) * 1000)::bigint AS now_ms`;
  return Number(rows[0].now_ms);
}

async function persistAccepted(
  tx: Prisma.TransactionClient,
  req: BidRequest,
  decision: Extract<Decision, { accepted: true }>,
  nowMs: number,
  prev: { version: number; bidSeq: number },
): Promise<{ version: number; versionBumped: boolean; actorSeq?: number }> {
  const at = new Date(nowMs);
  const actorRows = decision.newBids.filter((b) => b.bidderId === req.bidderId);
  const actorLast = actorRows.length > 0 ? actorRows[actorRows.length - 1] : undefined;

  if (decision.newBids.length > 0) {
    await tx.bid.createMany({
      data: decision.newBids.map((b) => ({
        auctionId: req.auctionId,
        bidderId: b.bidderId,
        amount: b.amount,
        kind: b.kind,
        seq: b.seq,
        createdAt: at,
        // The actor's own last row carries the client id; engine-generated rows have none.
        clientBidId: b === actorLast ? req.clientBidId : null,
      })),
    });
  }
  if (decision.maxBid) {
    await tx.maxBid.upsert({
      where: { auctionId_bidderId: { auctionId: req.auctionId, bidderId: req.bidderId } },
      create: {
        auctionId: req.auctionId,
        bidderId: req.bidderId,
        maxAmount: decision.maxBid.amount,
        setAt: at,
        active: true,
      },
      update: { maxAmount: decision.maxBid.amount, setAt: at, active: true },
    });
  }

  const versionBumped = decision.newBids.length > 0 || decision.extended;
  const version = prev.version + (versionBumped ? 1 : 0);
  await tx.auction.update({
    where: { id: req.auctionId },
    data: {
      currentPrice: decision.currentPrice,
      leaderId: decision.leaderId,
      bidSeq: prev.bidSeq + decision.newBids.length,
      endsAt: new Date(decision.endsAt),
      extensionCount: decision.extensionCount,
      version,
    },
  });
  return { version, versionBumped, actorSeq: actorLast?.seq };
}

export { storeReceipt };

/** The locked part of a bid / max bid (§7.1). */
export async function bidTransaction(
  prisma: PrismaClient,
  cfg: TxConfig,
  req: BidRequest,
): Promise<TxResult> {
  const { instanceId } = cfg;
  return prisma.$transaction(async (tx): Promise<TxResult> => {
    // 1. Serialize all bids of this auction across both instances.
    const locked = await tx.$queryRaw<{ id: number }[]>`
      SELECT id FROM auctions WHERE id = ${req.auctionId} FOR UPDATE`;
    if (locked.length === 0) {
      return { ack: { status: 'REJECTED', reason: 'AUCTION_NOT_FOUND', version: 0, instanceId } };
    }

    // 2. Idempotency: a retried request gets the original ack.
    const receipt = await tx.bidReceipt.findUnique({
      where: { bidderId_clientBidId: { bidderId: req.bidderId, clientBidId: req.clientBidId } },
    });
    if (receipt) return { ack: receipt.ack as unknown as BidAck };

    // 3. Authoritative time: the database clock, read after the lock is held (K2, EC-P2-03).
    const nowMs = await dbNowMs(tx);

    const auction = await tx.auction.findUniqueOrThrow({ where: { id: req.auctionId } });
    const bidder = await tx.user.findUnique({
      where: { id: req.bidderId },
      select: { id: true, status: true, paymentMethodId: true },
    });
    const bidRows = await tx.bid.findMany({
      where: { auctionId: req.auctionId, status: 'VALID' },
      orderBy: { seq: 'asc' },
      select: { bidderId: true, amount: true, kind: true, seq: true, createdAt: true },
    });
    const maxRows = await tx.maxBid.findMany({
      where: { auctionId: req.auctionId, active: true },
    });

    const decision: Decision = bidder
      ? decideBid({
          auction: {
            status: auction.status,
            sellerId: auction.sellerId,
            startingPrice: auction.startingPrice,
            currentPrice: auction.currentPrice,
            leaderId: auction.leaderId,
            endsAt: auction.endsAt ? auction.endsAt.getTime() : null,
            extensionCount: auction.extensionCount,
            bidSeq: auction.bidSeq,
          },
          bids: bidRows.map((b) => ({
            bidderId: b.bidderId,
            amount: b.amount,
            kind: b.kind,
            seq: b.seq,
            createdAt: b.createdAt.getTime(),
          })),
          maxBids: maxRows.map((m) => ({
            bidderId: m.bidderId,
            amount: m.maxAmount,
            setAt: m.setAt.getTime(),
          })),
          bidder: {
            id: bidder.id,
            status: bidder.status,
            hasPaymentMethod: bidder.paymentMethodId !== null,
          },
          action: { type: req.kind, amount: req.amount },
          now: nowMs,
          snipeWindowMs: cfg.snipeWindowMs,
          snipeMaxExtensions: cfg.snipeMaxExtensions,
          paymentsEnabled: cfg.paymentsEnabled,
        })
      : { accepted: false, reason: 'USER_SUSPENDED' };

    const request = { kind: req.kind, amount: req.amount, atMs: nowMs };

    if (!decision.accepted) {
      const ack: BidAck = {
        status: 'REJECTED',
        reason: decision.reason,
        version: auction.version,
        instanceId,
      };
      await storeReceipt(tx, req, request, ack);
      return { ack };
    }

    // 4. Persist (bids with sequential seq, max bid, auction state), then the receipt.
    const saved = await persistAccepted(tx, req, decision, nowMs, {
      version: auction.version,
      bidSeq: auction.bidSeq,
    });
    const ack: BidAck = {
      status: 'ACCEPTED',
      ...(saved.actorSeq !== undefined ? { seq: saved.actorSeq } : {}),
      version: saved.version,
      instanceId,
    };
    await storeReceipt(tx, req, request, ack);

    return {
      ack,
      committed: {
        auctionId: req.auctionId,
        actorId: req.bidderId,
        version: saved.version,
        versionBumped: saved.versionBumped,
        price: decision.currentPrice,
        leaderId: decision.leaderId,
        endsAtMs: decision.endsAt,
        extended: decision.extended,
        extensionCount: decision.extensionCount,
        reserveMet: reserveMet({
          reservePrice: auction.reservePrice,
          currentPrice: decision.currentPrice,
          leaderId: decision.leaderId,
        }),
        newBids: decision.newBids.map((b) => ({ ...b, atMs: nowMs })),
        serverNow: nowMs,
      },
    };
  }, TX_OPTIONS);
}
