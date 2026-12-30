import type { Auction, PrismaClient } from '@prisma/client';
import { AppError } from '../http/errors';
import { TX_OPTIONS, dbNowMs } from './bidTx';
import type { JobQueues } from './queues';
import { dbNow } from './snapshot';

export interface CreateInput {
  title: string;
  description: string;
  category: string;
  imageUrls: string[];
  startingPrice: number;
  reservePrice: number | null;
  durationSec?: number;
}

export interface UpdateInput {
  title?: string;
  description?: string;
  category?: string;
  imageUrls?: string[];
  startingPrice?: number;
  reservePrice?: number | null;
  durationSec?: number;
}

type Actor = { id: number; role: string };

/** Lead time used when a seller schedules without an explicit start (start "now"). */
export const START_NOW_LEAD_MS = 1_000;

const notEditable = (status: string) =>
  new AppError(
    409,
    'AUCTION_NOT_EDITABLE',
    `Auction is ${status}; only DRAFT or SCHEDULED can be edited`,
  );

/** Seller-side auction writes (P2.5). Edits and scheduling run under the auction row lock. */
export class AuctionService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly queues: JobQueues,
    private readonly defaultDurationSec: number,
  ) {}

  create(sellerId: number, input: CreateInput): Promise<Auction> {
    checkReserve(input.startingPrice, input.reservePrice);
    return this.prisma.auction.create({
      data: {
        sellerId,
        title: input.title,
        description: input.description,
        category: input.category,
        imageUrls: input.imageUrls,
        startingPrice: input.startingPrice,
        reservePrice: input.reservePrice,
        durationSec: input.durationSec ?? this.defaultDurationSec,
      },
    });
  }

  update(auctionId: number, actor: Actor, input: UpdateInput): Promise<Auction> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM auctions WHERE id = ${auctionId} FOR UPDATE`;
      const a = await ownedOrThrow(tx, auctionId, actor);
      if (a.status !== 'DRAFT' && a.status !== 'SCHEDULED') throw notEditable(a.status);

      const startingPrice = input.startingPrice ?? a.startingPrice;
      const reservePrice = input.reservePrice === undefined ? a.reservePrice : input.reservePrice;
      checkReserve(startingPrice, reservePrice);

      const durationSec = input.durationSec ?? a.durationSec;
      // A timing edit on a SCHEDULED auction moves ends_at; starts_at stays.
      const endsAt =
        a.status === 'SCHEDULED' && a.startsAt && input.durationSec !== undefined
          ? new Date(a.startsAt.getTime() + durationSec * 1000)
          : undefined;
      return tx.auction.update({
        where: { id: auctionId },
        data: {
          title: input.title,
          description: input.description,
          category: input.category,
          imageUrls: input.imageUrls,
          startingPrice,
          reservePrice,
          durationSec,
          ...(endsAt ? { endsAt, originalEndsAt: endsAt } : {}),
          version: a.version + 1,
        },
      });
    }, TX_OPTIONS);
  }

  async schedule(
    auctionId: number,
    actor: Actor,
    input: { startsAt?: Date; durationSec?: number },
  ): Promise<Auction> {
    const scheduled = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM auctions WHERE id = ${auctionId} FOR UPDATE`;
      const a = await ownedOrThrow(tx, auctionId, actor);
      if (a.status !== 'DRAFT') {
        throw new AppError(
          409,
          'AUCTION_NOT_SCHEDULABLE',
          `Auction is ${a.status}; only a DRAFT can be scheduled`,
        );
      }
      const now = await dbNowMs(tx);
      const startMs = input.startsAt ? input.startsAt.getTime() : now + START_NOW_LEAD_MS;
      if (startMs <= now)
        throw new AppError(400, 'STARTS_AT_IN_PAST', 'startsAt must be in the future');
      const durationSec = input.durationSec ?? a.durationSec;
      const endsAt = new Date(startMs + durationSec * 1000);
      return tx.auction.update({
        where: { id: auctionId },
        data: {
          status: 'SCHEDULED',
          startsAt: new Date(startMs),
          endsAt,
          originalEndsAt: endsAt,
          durationSec,
          version: a.version + 1,
        },
      });
    }, TX_OPTIONS);

    await this.queues.scheduleStart(
      auctionId,
      scheduled.startsAt!.getTime(),
      await dbNow(this.prisma),
    );
    return scheduled;
  }

  /** DRAFT / SCHEDULED auctions can be cancelled by their seller or an admin. */
  cancel(auctionId: number, actor: Actor): Promise<Auction> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM auctions WHERE id = ${auctionId} FOR UPDATE`;
      const a = await ownedOrThrow(tx, auctionId, actor);
      if (a.status !== 'DRAFT' && a.status !== 'SCHEDULED') {
        throw new AppError(409, 'AUCTION_NOT_CANCELLABLE', `Auction is ${a.status}`);
      }
      return tx.auction.update({
        where: { id: auctionId },
        data: { status: 'CANCELLED', version: a.version + 1 },
      });
    }, TX_OPTIONS);
  }
}

function checkReserve(startingPrice: number, reservePrice: number | null | undefined): void {
  if (reservePrice != null && reservePrice < startingPrice) {
    throw new AppError(400, 'INVALID_RESERVE', 'reservePrice must be at least the starting price');
  }
}

async function ownedOrThrow(
  tx: Pick<PrismaClient, 'auction'>,
  auctionId: number,
  actor: Actor,
): Promise<Auction> {
  const a = await tx.auction.findUnique({ where: { id: auctionId } });
  // Other sellers' auctions are hidden behind a 404.
  if (!a || (a.sellerId !== actor.id && actor.role !== 'ADMIN')) {
    throw new AppError(404, 'NOT_FOUND', 'Auction not found');
  }
  return a;
}
