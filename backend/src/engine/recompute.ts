import type { Prisma } from '@prisma/client';
import { replayWithSkips, type AuctionState, type BidAction } from '../domain';

export interface RebuiltState {
  currentPrice: number;
  leaderId: number | null;
  /** Number of replay actions that were skipped because they are no longer valid. */
  skipped: number;
}

interface TimedAction {
  at: number;
  /** Max bids apply before manual bids with the same millisecond. */
  tie: number;
  action: BidAction;
}

/**
 * Rebuilds price and leader from the remaining valid bids and active max bids (§7.7, OP-9/OP-11).
 * Engine-generated PROXY rows are outputs of `resolve`, not inputs, so only MANUAL rows and active
 * max bids are replayed. Later actions that are no longer valid after a removal are skipped.
 */
export async function rebuildAuctionState(
  tx: Prisma.TransactionClient,
  auctionId: number,
  startingPrice: number,
): Promise<RebuiltState> {
  const [bids, maxBids] = await Promise.all([
    tx.bid.findMany({
      where: { auctionId, status: 'VALID' },
      orderBy: { seq: 'asc' },
      select: { bidderId: true, amount: true, kind: true, seq: true, createdAt: true },
    }),
    tx.maxBid.findMany({
      where: { auctionId, active: true },
      select: { bidderId: true, maxAmount: true, setAt: true },
    }),
  ]);

  const timed: TimedAction[] = [];
  for (const max of maxBids) {
    timed.push({
      at: max.setAt.getTime(),
      tie: 0,
      action: {
        type: 'MAX',
        bidderId: max.bidderId,
        amount: max.maxAmount,
        at: max.setAt.getTime(),
      },
    });
  }
  for (const bid of bids) {
    if (bid.kind !== 'MANUAL') continue;
    timed.push({
      at: bid.createdAt.getTime(),
      tie: 1,
      action: {
        type: 'MANUAL',
        bidderId: bid.bidderId,
        amount: bid.amount,
        at: bid.createdAt.getTime(),
      },
    });
  }
  timed.sort((a, b) => a.at - b.at || a.tie - b.tie);

  const replay = replayWithSkips(
    startingPrice,
    timed.map((t) => t.action),
  );
  return finalState(replay.state, replay.skipped.length);
}

function finalState(state: AuctionState, skipped: number): RebuiltState {
  return {
    currentPrice: state.leaderId === null ? 0 : state.currentPrice,
    leaderId: state.leaderId,
    skipped,
  };
}
