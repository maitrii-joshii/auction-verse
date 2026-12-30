import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiFetch } from '../lib/api';
import { formatCents } from '../lib/format';
import type { SellerAuctionView } from '../lib/types';

/** `/seller/listings`: manage listings and watch live bids / results (P4.6, EV-P4-10). */
export function SellerListings() {
  const [rows, setRows] = useState<SellerAuctionView[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch<{ auctions: SellerAuctionView[] }>('/seller/auctions');
      setRows(res.auctions);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load listings');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    // Poll so live bids and the final result appear without the socket (EV-P4-10).
    const id = window.setInterval(() => void load(), 3_000);
    return () => window.clearInterval(id);
  }, [load]);

  return (
    <div className="seller-listings">
      <div className="page-head">
        <h1>My listings</h1>
        <div className="row">
          <button type="button" onClick={() => void load()}>
            Refresh
          </button>
          <Link className="button" to="/seller/new">
            New listing
          </Link>
        </div>
      </div>

      {error && <p className="error">{error}</p>}
      {loading && !error && <p className="muted">Loading…</p>}
      {!loading && rows.length === 0 && <p className="muted">You have no listings yet.</p>}

      <div className="listing-list">
        {rows.map((a) => (
          <ListingRow key={a.id} auction={a} onChange={() => void load()} />
        ))}
      </div>
    </div>
  );
}

function ListingRow({ auction, onChange }: { auction: SellerAuctionView; onChange: () => void }) {
  const [durationSec, setDurationSec] = useState(String(auction.durationSec || 120));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function schedule() {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/auctions/${auction.id}/schedule`, {
        method: 'POST',
        body: { durationSec: Number(durationSec) },
      });
      onChange();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Scheduling failed');
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/auctions/${auction.id}/cancel`, { method: 'POST' });
      onChange();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Cancel failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel listing-row">
      <div className="listing-main">
        <div className="row">
          <span className={`badge badge-${auction.status.toLowerCase()}`}>{auction.status}</span>
          <h3>{auction.title}</h3>
        </div>
        <p className="muted">
          {auction.category} · price {formatCents(auction.currentPrice)} · {auction.bidCount} bids ·
          leader {auction.leaderAlias ?? '—'}
        </p>
        {auction.reservePrice !== null && (
          <p className="muted">
            reserve {formatCents(auction.reservePrice)} · {auction.reserveMet ? 'met' : 'not met'}
          </p>
        )}
        {auction.status === 'ENDED' && (
          <p className={auction.outcome === 'SOLD' ? 'ok' : 'muted'}>
            {auction.outcome === 'SOLD'
              ? `SOLD to ${auction.winnerAlias} for ${formatCents(auction.finalPrice)}`
              : (auction.outcome ?? 'ENDED').replace('_', ' ')}
          </p>
        )}
        {error && <p className="error">{error}</p>}
      </div>

      <div className="listing-actions">
        <Link className="button" to={`/auctions/${auction.id}`}>
          Open room
        </Link>
        {auction.status === 'DRAFT' && (
          <>
            <label className="inline">
              secs
              <input
                type="number"
                min={1}
                value={durationSec}
                onChange={(e) => setDurationSec(e.target.value)}
                style={{ width: '5rem' }}
              />
            </label>
            <button type="button" onClick={() => void schedule()} disabled={busy}>
              Schedule now
            </button>
          </>
        )}
        {(auction.status === 'DRAFT' || auction.status === 'SCHEDULED') && (
          <button type="button" className="danger" onClick={() => void cancel()} disabled={busy}>
            Cancel
          </button>
        )}
      </div>
    </section>
  );
}
