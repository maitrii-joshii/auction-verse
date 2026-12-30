import type { AuctionEndedEvent, AuctionUpdateEvent } from './types';

/** Room name for an auction. */
export const roomName = (auctionId: number): string => `auction:${auctionId}`;

/**
 * Broadcast port. API instances implement it with the Socket.IO server (Redis adapter); the worker
 * implements it with `@socket.io/redis-emitter`. Both reach clients on both instances.
 */
export interface Publisher {
  auctionUpdate(event: AuctionUpdateEvent): void;
  auctionEnded(event: AuctionEndedEvent): void;
}
