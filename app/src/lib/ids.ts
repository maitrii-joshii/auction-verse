/**
 * Generates the idempotency key for a bid request. `client_bid_id` is unique per bidder on the
 * server, so a retry after a timeout returns the original ack instead of creating a duplicate bid
 * (§7.1, EC-P2-02). The backend schema allows only [A-Za-z0-9_-] with length 8..64.
 */
export function newClientBidId(): string {
  const uuid =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : fallbackId();
  return uuid.replace(/[^A-Za-z0-9_-]/g, '');
}

function fallbackId(): string {
  const random = Math.random().toString(36).slice(2);
  return `${Date.now().toString(36)}-${random}`;
}
