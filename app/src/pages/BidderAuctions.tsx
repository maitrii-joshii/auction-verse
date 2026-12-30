import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../lib/api';
import { AuctionCard } from '../components/AuctionCard';
import type { BidderAuctionView } from '../lib/types';

/**
 * `/bidder/auctions`: the bidder's own history (P4.7). Two lists come straight from the server:
 * every auction the bidder took part in, and the items that were sold to them. The page renders
 * server values only — it never derives a winner or a price.
 */
export function BidderAuctions() {
  const [participating, setParticipating] = useState<BidderAuctionView[]>([]);
  const [won, setWon] = useState<BidderAuctionView[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch<{ auctions: BidderAuctionView[]; won: BidderAuctionView[] }>(
        '/bidder/auctions',
      );
      setParticipating(res.auctions);
      setWon(res.won);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load your auctions');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    // Poll so live prices and results stay fresh without the socket.
    const id = window.setInterval(() => void load(), 10_000);
    return () => window.clearInterval(id);
  }, [load]);

  return (
    <div className="bidder-auctions">
      <div className="page-head">
        <h1>My bids</h1>
        <button type="button" onClick={() => void load()}>
          Refresh
        </button>
      </div>

      {error && <p className="error">{error}</p>}
      {loading && !error && <p className="muted">Loading…</p>}

      <section>
        <h2>Items you won ({won.length})</h2>
        {!loading && won.length === 0 && <p className="muted">You have not won any items yet.</p>}
        <div className="card-grid">
          {won.map((a) => (
            <AuctionCard key={a.id} auction={a} myBid={a.myHighestBid} />
          ))}
        </div>
      </section>

      <section>
        <h2>Auctions you bid on ({participating.length})</h2>
        {!loading && participating.length === 0 && (
          <p className="muted">You have not bid on any auctions yet.</p>
        )}
        <div className="card-grid">
          {participating.map((a) => (
            <AuctionCard key={a.id} auction={a} myBid={a.myHighestBid} />
          ))}
        </div>
      </section>
    </div>
  );
}
