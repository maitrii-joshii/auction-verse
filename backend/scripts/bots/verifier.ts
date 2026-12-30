import { determineOutcome, inc, replay, type AuctionState, type BidAction } from '../../src/domain';
import type {
  AuditAuction,
  AuditBid,
  AuditMaxBid,
  AuditReceipt,
  Check,
  VerifyInput,
  VerifyResult,
} from './types';

/**
 * The load-test verifier (P3.4, §7.4, K14). Pure function over the audit data and the bot records,
 * so it is unit-tested directly on altered audit data (EV-P3-02, EV-P3-05) and reused by the load
 * test. The checks are deliberately independent of `domain.resolve`: a rule bug shared by the
 * engine and the replayer is still caught by the gap / monotonicity / last-row / ceiling checks.
 */
export function verifyLoadTest(input: VerifyInput): VerifyResult {
  const { audit, sends, lost, maxExtensions } = input;
  const { auction, maxBids, receipts } = audit;
  const validBids = audit.bids.filter((b) => b.status === 'VALID').sort((a, b) => a.seq - b.seq);

  const checks: Check[] = [];
  const add = (id: string, title: string, ok: boolean, detail: string): void => {
    checks.push({ id, title, ok, detail });
  };

  // 1. sent == acked: every request got exactly one ack (no bid lost in transit, EC-P3-01).
  add(
    'sent-eq-acked',
    'Every bid got an ack (none lost in transit)',
    lost === 0,
    `${sends.length} acked, ${lost} without ack`,
  );

  // 1b. The server recorded exactly the requests we sent.
  add(
    'acked-eq-receipts',
    'Acked requests = stored receipts',
    receipts.length === sends.length,
    `sent ${sends.length}, receipts ${receipts.length}`,
  );

  // 2. Accepted acks == recorded bid rows, matched by client_bid_id (both directions).
  const acceptedWithSeq = sends.filter(
    (s) => s.ack.status === 'ACCEPTED' && s.ack.seq !== undefined,
  );
  const rowsWithClient = validBids.filter((b) => b.clientBidId !== null);
  const rowByClient = new Map(rowsWithClient.map((b) => [b.clientBidId as string, b]));
  const sendByClient = new Map(acceptedWithSeq.map((s) => [s.clientBidId, s]));
  const rowMismatch: string[] = [];
  for (const send of acceptedWithSeq) {
    const row = rowByClient.get(send.clientBidId);
    if (!row) rowMismatch.push(`no row for ${send.clientBidId}`);
    else if (row.bidderId !== send.bidderId)
      rowMismatch.push(`bidder mismatch for ${send.clientBidId}`);
    else if (row.seq !== send.ack.seq) rowMismatch.push(`seq mismatch for ${send.clientBidId}`);
  }
  for (const row of rowsWithClient) {
    if (!sendByClient.has(row.clientBidId as string))
      rowMismatch.push(`orphan row ${row.clientBidId}`);
  }
  add(
    'accepted-eq-rows',
    'Accepted acks = recorded bid rows (by client_bid_id)',
    rowMismatch.length === 0 && acceptedWithSeq.length === rowsWithClient.length,
    rowMismatch.length === 0
      ? `${acceptedWithSeq.length} accepted, ${rowsWithClient.length} rows`
      : rowMismatch.slice(0, 3).join('; '),
  );

  // 3. seq is 1..N with no gaps or duplicates.
  const lastSeq = validBids.length > 0 ? validBids[validBids.length - 1].seq : 0;
  const seqOk = validBids.every((b, i) => b.seq === i + 1);
  add(
    'seq-contiguous',
    'seq is 1..N with no gaps or duplicates',
    seqOk,
    `${validBids.length} rows, last seq ${lastSeq}`,
  );

  add(
    'bidseq-matches',
    'auction.bid_seq = number of bid rows',
    auction.bidSeq === validBids.length,
    `bid_seq ${auction.bidSeq}, rows ${validBids.length}`,
  );

  // 4. Prices never decrease.
  let drop = '';
  for (let i = 1; i < validBids.length; i++) {
    if (validBids[i].amount < validBids[i - 1].amount) {
      drop = `seq ${validBids[i - 1].seq} (${validBids[i - 1].amount}) -> seq ${validBids[i].seq} (${validBids[i].amount})`;
      break;
    }
  }
  add(
    'prices-monotonic',
    'Prices never decrease',
    drop === '',
    drop || `${validBids.length} steps`,
  );

  // 5. The last bid row carries the current price and the leader.
  const last = validBids.length > 0 ? validBids[validBids.length - 1] : null;
  add(
    'price-eq-last-bid',
    'Current price = amount of the last bid row',
    last ? auction.currentPrice === last.amount : auction.currentPrice === 0,
    `price ${auction.currentPrice}, last ${last ? last.amount : 'none'}`,
  );
  add(
    'leader-eq-last-bid',
    'Leader = bidder of the last bid row',
    last ? auction.leaderId === last.bidderId : auction.leaderId === null,
    `leader ${auction.leaderId}, last ${last ? last.bidderId : 'none'}`,
  );

  // 6. Outcome is valid: exactly one winner, or a correct no-sale result (EC-P3-05).
  const expected = expectedOutcome(auction);
  add(
    'outcome-valid',
    'Outcome matches the stored state (one winner or a valid no-sale)',
    auction.outcome === expected.status &&
      auction.finalPrice === expected.finalPrice &&
      auction.winnerId === expected.winnerId,
    `stored ${describeOutcome(auction)}, expected ${expected.status}/${expected.winnerId ?? '-'}/${expected.finalPrice ?? '-'}`,
  );

  // 7. Replay: replaying the committed log through domain.replay reproduces the final state.
  const replayed = replayMatches(auction, validBids, receipts);
  add(
    'replay-match',
    'domain.replay reproduces price, leader, winner and bid rows',
    replayed.ok,
    replayed.detail,
  );

  // 8. Top-two-ceiling check: independent of the resolve price path (K14, EC-P3-08).
  const ceilings = topTwoCeilings(auction, validBids, maxBids);
  add(
    'top-two-ceilings',
    'Final price is consistent with the top two ceilings',
    ceilings.ok,
    ceilings.detail,
  );

  // 9. Anti-snipe extensions within the cap.
  add(
    'extensions-le-cap',
    'Anti-snipe extensions <= cap',
    auction.extensionCount <= maxExtensions,
    `${auction.extensionCount}/${maxExtensions}`,
  );

  // 10. Traffic reached both instances through Nginx (P1-8).
  const perInstance = new Map<string, number>();
  for (const send of sends) {
    perInstance.set(send.ack.instanceId, (perInstance.get(send.ack.instanceId) ?? 0) + 1);
  }
  const instances = [...perInstance.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  add(
    'both-instances',
    'Traffic reached at least two instances (through Nginx)',
    instances.length >= 2,
    instances.map(([id, n]) => `${id}:${n}`).join(', ') || 'no acks',
  );

  return { ok: checks.every((c) => c.ok), checks };
}

/** The outcome implied by the stored state, computed independently of the domain. */
function expectedOutcome(auction: AuditAuction): {
  status: 'SOLD' | 'RESERVE_NOT_MET' | 'NO_BIDS';
  winnerId: number | null;
  finalPrice: number | null;
} {
  if (auction.bidSeq === 0 || auction.leaderId === null) {
    return { status: 'NO_BIDS', winnerId: null, finalPrice: null };
  }
  if (auction.reservePrice !== null && auction.currentPrice < auction.reservePrice) {
    return { status: 'RESERVE_NOT_MET', winnerId: null, finalPrice: auction.currentPrice };
  }
  return { status: 'SOLD', winnerId: auction.leaderId, finalPrice: auction.currentPrice };
}

function describeOutcome(auction: AuditAuction): string {
  return `${auction.outcome}/${auction.winnerId ?? '-'}/${auction.finalPrice ?? '-'}`;
}

/** Committed actions in commit order (receipt id order = order under the auction row lock). */
function acceptedActions(receipts: AuditReceipt[]): { actions: BidAction[]; errors: string[] } {
  const actions: BidAction[] = [];
  const errors: string[] = [];
  for (const receipt of receipts) {
    if (receipt.ack.status !== 'ACCEPTED') continue;
    const { kind, amount, atMs } = receipt.request;
    if (
      (kind !== 'MANUAL' && kind !== 'MAX') ||
      !Number.isFinite(amount) ||
      !Number.isFinite(atMs)
    ) {
      errors.push(`bad request for ${receipt.clientBidId}`);
      continue;
    }
    actions.push({ type: kind, bidderId: receipt.bidderId, amount, at: atMs });
  }
  return { actions, errors };
}

function replayMatches(
  auction: AuditAuction,
  validBids: AuditBid[],
  receipts: AuditReceipt[],
): { ok: boolean; detail: string } {
  const { actions, errors } = acceptedActions(receipts);
  if (errors.length > 0) return { ok: false, detail: errors.slice(0, 3).join('; ') };

  let state: AuctionState;
  try {
    state = replay(auction.startingPrice, actions);
  } catch (err) {
    return { ok: false, detail: `replay rejected a committed action: ${(err as Error).message}` };
  }

  const outcome = determineOutcome(state, auction.reservePrice);
  const winnerId = outcome.status === 'SOLD' ? outcome.winnerId : null;
  const finalPrice = outcome.status === 'NO_BIDS' ? null : outcome.finalPrice;

  const problems: string[] = [];
  if (state.currentPrice !== auction.currentPrice)
    problems.push(`price ${state.currentPrice} != ${auction.currentPrice}`);
  if (state.leaderId !== auction.leaderId)
    problems.push(`leader ${state.leaderId} != ${auction.leaderId}`);
  if (outcome.status !== auction.outcome)
    problems.push(`outcome ${outcome.status} != ${auction.outcome}`);
  if (winnerId !== auction.winnerId) problems.push(`winner ${winnerId} != ${auction.winnerId}`);
  if (finalPrice !== auction.finalPrice)
    problems.push(`finalPrice ${finalPrice} != ${auction.finalPrice}`);

  if (state.bids.length !== validBids.length) {
    problems.push(`replayed ${state.bids.length} bids != ${validBids.length} rows`);
  } else {
    for (let i = 0; i < validBids.length; i++) {
      const r = state.bids[i];
      const b = validBids[i];
      if (
        r.seq !== b.seq ||
        r.bidderId !== b.bidderId ||
        r.amount !== b.amount ||
        r.kind !== b.kind
      ) {
        problems.push(
          `row ${i + 1}: replay ${r.bidderId}/${r.amount}/${r.kind} != db ${b.bidderId}/${b.amount}/${b.kind}`,
        );
        break;
      }
    }
  }

  return {
    ok: problems.length === 0,
    detail:
      problems.length === 0
        ? `${state.bids.length} bids replayed`
        : problems.slice(0, 3).join('; '),
  };
}

interface Ceiling {
  bidderId: number;
  amount: number;
  setAt: number;
}

/** Per-bidder ceiling = max(highest manual bid, active max bid); earliest `setAt` breaks ties. */
function computeCeilings(validBids: AuditBid[], maxBids: AuditMaxBid[]): Ceiling[] {
  const map = new Map<number, Ceiling>();
  const consider = (bidderId: number, amount: number, setAt: number): void => {
    const current = map.get(bidderId);
    if (
      !current ||
      amount > current.amount ||
      (amount === current.amount && setAt < current.setAt)
    ) {
      map.set(bidderId, { bidderId, amount, setAt });
    }
  };
  for (const bid of validBids) {
    if (bid.kind === 'MANUAL') consider(bid.bidderId, bid.amount, Date.parse(bid.createdAt));
  }
  for (const max of maxBids) {
    if (max.active) consider(max.bidderId, max.maxAmount, Date.parse(max.setAt));
  }
  return [...map.values()].sort((a, b) => b.amount - a.amount || a.setAt - b.setAt);
}

function topTwoCeilings(
  auction: AuditAuction,
  validBids: AuditBid[],
  maxBids: AuditMaxBid[],
): { ok: boolean; detail: string } {
  if (validBids.length === 0) {
    return { ok: auction.currentPrice === 0, detail: 'no bids' };
  }
  const ceilings = computeCeilings(validBids, maxBids);
  if (ceilings.length === 0) return { ok: false, detail: 'bids exist but no ceilings' };

  const [first, second] = ceilings;
  const problems: string[] = [];
  if (auction.leaderId !== first.bidderId)
    problems.push(`leader ${auction.leaderId} != top ceiling ${first.bidderId}`);
  if (auction.currentPrice > first.amount)
    problems.push(`price ${auction.currentPrice} > top ceiling ${first.amount}`);
  if (auction.outcome === 'SOLD' && auction.winnerId !== first.bidderId)
    problems.push(`winner ${auction.winnerId} != top ceiling ${first.bidderId}`);
  if (second) {
    // The runner-up's ceiling must have pushed the price, unless the winner's ceiling capped it.
    const floor = Math.min(first.amount, second.amount + inc(second.amount));
    if (auction.currentPrice < floor)
      problems.push(`price ${auction.currentPrice} < runner-up floor ${floor}`);
  }

  return {
    ok: problems.length === 0,
    detail:
      problems.length === 0
        ? `c1=${first.amount} (#${first.bidderId}), c2=${second ? second.amount : '-'}, price ${auction.currentPrice}`
        : problems.join('; '),
  };
}
