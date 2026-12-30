/**
 * Offer state helpers for the next-highest-bidder flow (P6.3, §7.8). Pure so the accept/decline/expiry
 * decisions are unit-tested without a database (EC-P6-04, EC-P6-08).
 */

export type AttemptStatus =
  | 'PENDING'
  | 'OFFERED'
  | 'SUCCEEDED'
  | 'FAILED'
  | 'DECLINED'
  | 'EXPIRED';

export interface OfferState {
  status: AttemptStatus;
  /** Set when the attempt was offered; null otherwise. */
  offerExpiresAt: Date | null;
}

/** An offer is live only while it is OFFERED and its TTL has not passed. */
export function isOfferExpired(offer: OfferState, nowMs: number): boolean {
  return (
    offer.status === 'OFFERED' &&
    offer.offerExpiresAt !== null &&
    nowMs >= offer.offerExpiresAt.getTime()
  );
}

/** Accept/decline is allowed only on a live offer (EC-P6-08: an expired offer is rejected). */
export function isOfferActionable(offer: OfferState, nowMs: number): boolean {
  return offer.status === 'OFFERED' && !isOfferExpired(offer, nowMs);
}

/** Statuses that end the flow for one attempt; the payment worker never charges them again (OP-6). */
export function isTerminal(status: AttemptStatus): boolean {
  return status === 'SUCCEEDED' || status === 'FAILED' || status === 'DECLINED' || status === 'EXPIRED';
}
