import type { Socket } from 'socket.io';
import type { PrismaClient } from '@prisma/client';
import type { ZodTypeAny } from 'zod';
import type { Logger } from '../logger';
import type { BidService } from '../engine/bidService';
import type { RateLimiter } from '../engine/rateLimit';
import { roomName } from '../engine/publisher';
import {
  bidPlaceSchema,
  maxBidSetSchema,
  roomJoinSchema,
  roomLeaveSchema,
  snapshotSchema,
  timePingSchema,
} from '../engine/schemas';
import { dbNow, loadSnapshot } from '../engine/snapshot';
import type { BidAck } from '../engine/types';

type Ack = (response: unknown) => void;

export interface HandlerDeps {
  prisma: PrismaClient;
  logger: Logger;
  bidService: BidService;
  limiter: RateLimiter;
  instanceId: string;
  maxExtensions: number;
}

/**
 * Registers the client -> server events (§6.1). Every handler validates its payload with zod and
 * answers exactly once through the ack callback (every bid gets one ack).
 */
export function registerHandlers(socket: Socket, deps: HandlerDeps): void {
  const { prisma, logger, bidService, limiter, instanceId, maxExtensions } = deps;
  const user = socket.data.user;

  const on = <T>(event: string, schema: ZodTypeAny, fn: (p: T, reply: Ack) => Promise<void>) => {
    socket.on(event, (payload: unknown, ack?: unknown) => {
      const reply: Ack = typeof ack === 'function' ? (ack as Ack) : () => undefined;
      const parsed = schema.safeParse(payload);
      if (!parsed.success) {
        reply({ status: 'REJECTED', reason: 'INVALID_PAYLOAD', version: 0, instanceId });
        return;
      }
      fn(parsed.data as T, reply).catch((err: Error) => {
        logger.error({ err: err.message, event, userId: user.id }, 'socket handler failed');
        reply({ status: 'REJECTED', reason: 'INTERNAL_ERROR', version: 0, instanceId });
      });
    });
  };

  const sendSnapshot = async (auctionId: number, reply: Ack, join: boolean): Promise<void> => {
    const snapshot = await loadSnapshot(prisma, auctionId, maxExtensions);
    if (!snapshot) {
      // Unknown room: error ack, the client is not added to any room (EC-P2-10).
      reply({ status: 'ERROR', reason: 'AUCTION_NOT_FOUND', instanceId });
      return;
    }
    if (join) await socket.join(roomName(auctionId));
    socket.emit('auction:snapshot', snapshot);
    reply({ status: 'OK', instanceId, version: snapshot.auction.version });
  };

  on<{ auctionId: number }>('room:join', roomJoinSchema, (p, reply) =>
    sendSnapshot(p.auctionId, reply, true),
  );
  on<{ auctionId: number }>('snapshot:get', snapshotSchema, (p, reply) =>
    sendSnapshot(p.auctionId, reply, false),
  );
  on<{ auctionId: number }>('room:leave', roomLeaveSchema, async (p, reply) => {
    await socket.leave(roomName(p.auctionId));
    reply({ status: 'OK', instanceId });
  });

  type BidPayload = { auctionId: number; amount?: number; maxAmount?: number; clientBidId: string };
  const bidHandler =
    (kind: 'MANUAL' | 'MAX') =>
    async (p: BidPayload, reply: Ack): Promise<void> => {
      if (!limiter.allow(user.id)) {
        const rejected: BidAck = {
          status: 'REJECTED',
          reason: 'RATE_LIMITED',
          version: 0,
          instanceId,
        };
        reply(rejected);
        return;
      }
      reply(
        await bidService.submit({
          auctionId: p.auctionId,
          bidderId: user.id,
          kind,
          amount: (kind === 'MANUAL' ? p.amount : p.maxAmount) as number,
          clientBidId: p.clientBidId,
        }),
      );
    };
  on<BidPayload>('bid:place', bidPlaceSchema, bidHandler('MANUAL'));
  on<BidPayload>('maxbid:set', maxBidSetSchema, bidHandler('MAX'));

  // Clock sync (§7.3): the server answers with its clock; the client computes rtt and offset.
  on<{ t0: number }>('time:ping', timePingSchema, async (p, reply) => {
    reply({ t0: p.t0, serverNow: await dbNow(prisma), instanceId });
  });
}
