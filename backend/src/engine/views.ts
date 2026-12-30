import type { Auction, Bid, User } from '@prisma/client';
import { inc } from '../domain';
import type { AuctionUpdateEvent, AuctionView, PublicBid } from './types';

type AuctionWithPeople = Auction & {
  seller: Pick<User, 'displayName'>;
  leader: Pick<User, 'displayName'> | null;
  winner: Pick<User, 'displayName'> | null;
};

/**
 * Builds the public view of an auction. The reserve amount is used only to compute `reserveMet` and
 * is never copied into the result (EC-P2-19). `reserveMet` is null when the auction has no reserve.
 */
export function toAuctionView(
  a: AuctionWithPeople,
  opts: { maxExtensions: number; serverNow: number },
): AuctionView {
  const hasBids = a.bidSeq > 0 && a.leaderId !== null;
  return {
    id: a.id,
    title: a.title,
    description: a.description,
    category: a.category,
    imageUrls: a.imageUrls,
    sellerAlias: a.seller.displayName,
    status: a.status,
    startingPrice: a.startingPrice,
    currentPrice: a.currentPrice,
    minNextBid: hasBids ? a.currentPrice + inc(a.currentPrice) : a.startingPrice,
    leaderAlias: a.leader?.displayName ?? null,
    startsAt: a.startsAt?.toISOString() ?? null,
    endsAt: a.endsAt?.toISOString() ?? null,
    extensionCount: a.extensionCount,
    maxExtensions: opts.maxExtensions,
    version: a.version,
    reserveMet: reserveMet(a),
    bidCount: a.bidSeq,
    outcome: a.outcome,
    winnerAlias: a.winner?.displayName ?? null,
    finalPrice: a.finalPrice,
    serverNow: opts.serverNow,
  };
}

export function reserveMet(
  a: Pick<Auction, 'reservePrice' | 'currentPrice' | 'leaderId'>,
): boolean | null {
  if (a.reservePrice === null) return null;
  return a.leaderId !== null && a.currentPrice >= a.reservePrice;
}

export function toPublicBid(bid: Bid & { bidder: Pick<User, 'displayName'> }): PublicBid {
  return {
    seq: bid.seq,
    amount: bid.amount,
    kind: bid.kind,
    bidderAlias: bid.bidder.displayName,
    at: bid.createdAt.toISOString(),
  };
}

export function toUpdateEvent(view: AuctionView, newBids: PublicBid[]): AuctionUpdateEvent {
  return {
    auctionId: view.id,
    status: view.status,
    version: view.version,
    price: view.currentPrice,
    minNextBid: view.minNextBid,
    leaderAlias: view.leaderAlias,
    endsAt: view.endsAt,
    serverNow: view.serverNow,
    extensionCount: view.extensionCount,
    reserveMet: view.reserveMet,
    newBids,
  };
}
