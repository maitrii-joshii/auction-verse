import type http from 'node:http';
import { Server } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import type { PrismaClient } from '@prisma/client';
import type { Redis } from 'ioredis';
import type { Config } from '../config';
import type { Logger } from '../logger';
import type { BidService } from '../engine/bidService';
import { RateLimiter } from '../engine/rateLimit';
import { roomName, userRoom, type Publisher } from '../engine/publisher';
import { createHandshakeAuth } from './handshake';
import { registerHandlers } from './handlers';

export interface Gateway {
  io: Server;
  publisher: Publisher;
  /** Disconnects all sockets of a user (admin suspension, P5). */
  disconnectUser(userId: number): void;
}

export interface GatewayDeps {
  httpServer: http.Server;
  config: Config;
  logger: Logger;
  prisma: PrismaClient;
  redis: Redis;
  bidService: BidService;
}

/** Per-user bid event limit: BID_RATE_LIMIT events per BID_RATE_WINDOW_MS (§10, EC-P2-13). */
const BID_RATE_LIMIT = 20;
const BID_RATE_WINDOW_MS = 1_000;

/**
 * Socket.IO server (§6.1, K3): WebSocket-only transport, JWT checked in the handshake, Redis adapter
 * so broadcasts reach clients on both API instances.
 */
export function createGateway(deps: GatewayDeps): Gateway {
  const { config, logger, prisma } = deps;

  const io = new Server(deps.httpServer, {
    transports: ['websocket'],
    serveClient: false,
    maxHttpBufferSize: 100_000,
    pingInterval: 10_000,
    pingTimeout: 10_000,
  });
  const pub = deps.redis.duplicate();
  const sub = deps.redis.duplicate();
  for (const c of [pub, sub]) {
    c.on('error', (e: Error) => logger.error({ err: e.message }, 'socket.io adapter redis error'));
  }
  io.adapter(createAdapter(pub, sub));

  io.use(createHandshakeAuth({ prisma, jwtSecret: config.jwt.secret }));

  const limiter = new RateLimiter(BID_RATE_LIMIT, BID_RATE_WINDOW_MS);
  setInterval(() => limiter.sweep(), 60_000).unref();

  io.on('connection', (socket) => {
    // Used by the admin suspension flow to disconnect this user on every instance (P5).
    void socket.join(userRoom(socket.data.user.id));
    registerHandlers(socket, {
      prisma,
      logger,
      bidService: deps.bidService,
      limiter,
      instanceId: config.instanceId,
      maxExtensions: config.auction.snipeMaxExtensions,
    });
  });

  const publisher: Publisher = {
    auctionUpdate: (event) => void io.to(roomName(event.auctionId)).emit('auction:update', event),
    auctionEnded: (event) => void io.to(roomName(event.auctionId)).emit('auction:ended', event),
    auctioneerSay: (event) => void io.to(roomName(event.auctionId)).emit('auctioneer:say', event),
    bidCancelled: (event) => void io.to(roomName(event.auctionId)).emit('bid:cancelled', event),
    disconnectUser: (userId) => io.in(userRoom(userId)).disconnectSockets(true),
  };

  return {
    io,
    publisher,
    disconnectUser(userId: number) {
      for (const s of io.sockets.sockets.values()) {
        if (s.data.user?.id === userId) s.disconnect(true);
      }
    },
  };
}
