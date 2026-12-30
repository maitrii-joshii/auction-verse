import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../lib/api';
import { AuctionCard } from '../components/AuctionCard';
import type { AuctionView } from '../lib/types';

/** `/auctions`: live and upcoming lists, refreshed every 10 s (P4.3, §5.2, EV-P4-12). */
export function Auctions() {
  const [live, setLive] = useState<AuctionView[]>([]);
  const [upcoming, setUpcoming] = useState<AuctionView[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const [l, u] = await Promise.all([
        apiFetch<{ auctions: AuctionView[] }>('/auctions?status=live'),
        apiFetch<{ auctions: AuctionView[] }>('/auctions?status=upcoming'),
      ]);
      setLive(l.auctions);
      setUpcoming(u.auctions);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load auctions');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const id = window.setInterval(() => void load(), 10_000);
    return () => window.clearInterval(id);
  }, [load]);

  return (
    <div className="auctions-page">
      <div className="page-head">
        <h1>Auctions</h1>
        <button type="button" onClick={() => void load()}>
          Refresh
        </button>
      </div>

      {error && <p className="error">{error}</p>}
      {loading && !error && <p className="muted">Loading…</p>}

      <section>
        <h2>Live now ({live.length})</h2>
        {live.length === 0 && !loading && <p className="muted">No live auctions right now.</p>}
        <div className="card-grid">
          {live.map((a) => (
            <AuctionCard key={a.id} auction={a} />
          ))}
        </div>
      </section>

      <section>
        <h2>Upcoming ({upcoming.length})</h2>
        {upcoming.length === 0 && !loading && <p className="muted">No upcoming auctions.</p>}
        <div className="card-grid">
          {upcoming.map((a) => (
            <AuctionCard key={a.id} auction={a} />
          ))}
        </div>
      </section>
    </div>
  );
}
