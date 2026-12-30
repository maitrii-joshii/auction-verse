import type { AuctionEndedEvent, AuctionUpdateEvent } from './types';

/** Room name for an auction. */
export const roomName = (auctionId: number): string => `auction:${auctionId}`;

/** Per-user room, used to disconnect a suspended user's sockets on every instance (P5). */
export const userRoom = (userId: number): string => `user:${userId}`;

export interface AuctioneerSayEvent {
  auctionId: number;
  text: string;
  eventVersion: number;
  source: 'LLM' | 'TEMPLATE';
}

export interface BidCancelledEvent {
  auctionId: number;
  /** 0 for a state change without one specific bid (for example an account suspension). */
  bidId: number;
  version: number;
  reason: 'ADMIN_CANCEL' | 'ACCOUNT_SUSPENDED';
}

/**
 * Broadcast port. API instances implement it with the Socket.IO server (Redis adapter); the worker
 * implements it with `@socket.io/redis-emitter`. Both reach clients on both instances.
 */
export interface Publisher {
  auctionUpdate(event: AuctionUpdateEvent): void;
  auctionEnded(event: AuctionEndedEvent): void;
  auctioneerSay(event: AuctioneerSayEvent): void;
  bidCancelled(event: BidCancelledEvent): void;
  /** Admin suspension: close every socket of the user, on both instances. */
  disconnectUser(userId: number): void;
}
