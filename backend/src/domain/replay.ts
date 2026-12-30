import { resolveBid } from './resolve';
import {
  createAuctionState,
  type AuctionState,
  type BidAction,
  type RejectionReason,
} from './types';

export interface SkippedAction {
  index: number;
  action: BidAction;
  reason: RejectionReason;
}

export interface TolerantReplayResult {
  state: AuctionState;
  skipped: SkippedAction[];
}

/**
 * Tolerant replay: used when part of a history is removed (bid cancellation, account
 * suspension). Later actions may no longer be valid on the rebuilt state, so they are
 * skipped and reported instead of throwing.
 */
export function replayWithSkips(
  startingPrice: number,
  actions: readonly BidAction[],
): TolerantReplayResult {
  const skipped: SkippedAction[] = [];
  const state = actions.reduce((current, action, index) => {
    const result = resolveBid(current, action);
    if (!result.accepted) {
      skipped.push({ index, action, reason: result.reason });
      return current;
    }
    return result.state;
  }, createAuctionState(startingPrice));
  return { state, skipped };
}

/**
 * Strict replay: rebuilds the auction state from a chronological list of valid actions.
 * Throws if an action is rejected, because that means the input was not a valid history
 * (used by the load-test verifier, where any rejection is a defect).
 */
export function replay(startingPrice: number, actions: readonly BidAction[]): AuctionState {
  return actions.reduce((state, action, index) => {
    const result = resolveBid(state, action);
    if (!result.accepted) {
      throw new Error(`Cannot replay rejected action at index ${index}: ${result.reason}`);
    }
    return result.state;
  }, createAuctionState(startingPrice));
}
