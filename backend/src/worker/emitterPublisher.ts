import { Emitter } from '@socket.io/redis-emitter';
import type { Redis } from 'ioredis';
import { roomName, type Publisher } from '../engine/publisher';

/**
 * Publisher for the worker process: it has no Socket.IO server, so it publishes through
 * `@socket.io/redis-emitter`, which the API instances' Redis adapter delivers to their clients.
 */
export function createEmitterPublisher(redis: Redis): Publisher {
  const emitter = new Emitter(redis);
  return {
    auctionUpdate: (event) =>
      void emitter.to(roomName(event.auctionId)).emit('auction:update', event),
    auctionEnded: (event) =>
      void emitter.to(roomName(event.auctionId)).emit('auction:ended', event),
  };
}
