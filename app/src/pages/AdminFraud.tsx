import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, apiFetch } from '../lib/api';

/**
 * `/admin/fraud`: skeleton for the fraud dashboard (P4.7). The list and the actions are wired to the
 * admin endpoints documented in §6.1; they light up when Phase 5 adds `/admin/fraud-alerts`,
 * `/admin/bids/:id/cancel`, `/admin/users/:id/suspend` and `/admin/fraud-alerts/:id/dismiss`.
 */

interface FraudAlert {
  id: number;
  userId: number;
  auctionId: number | null;
  score: number;
  status: string;
  explanation: string | null;
  /** P5 fills these so the table can name the user/auction and cancel the leading bid. */
  userName?: string;
  auctionTitle?: string;
  leadingBidId?: number | null;
}

export function AdminFraud() {
  const [alerts, setAlerts] = useState<FraudAlert[]>([]);
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch<{ alerts: FraudAlert[] }>('/admin/fraud-alerts');
      setAlerts(res.alerts);
      setUnavailable(false);
      setError(null);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        // Endpoint not built yet (P5). Keep the page as a placeholder.
        setUnavailable(true);
        setAlerts([]);
      } else {
        setError(e instanceof Error ? e.message : 'Failed to load alerts');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(id: number, run: () => Promise<unknown>) {
    setBusyId(id);
    setError(null);
    try {
      await run();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Action failed');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="admin-fraud">
      <div className="page-head">
        <h1>Fraud alerts</h1>
        <button type="button" onClick={() => void load()}>
          Refresh
        </button>
      </div>

      {unavailable && (
        <section className="panel">
          <p className="muted">
            The fraud dashboard is a Phase 4 skeleton. Alerts, explanations and the admin actions
            (cancel bid, suspend, dismiss) are connected in Phase 5.
          </p>
        </section>
      )}

      {error && <p className="error">{error}</p>}
      {loading && !unavailable && <p className="muted">Loading…</p>}

      {!loading && !unavailable && alerts.length === 0 && <p className="muted">No open alerts.</p>}

      {alerts.length > 0 && (
        <table className="alerts">
          <thead>
            <tr>
              <th>User</th>
              <th>Auction</th>
              <th>Score</th>
              <th>Explanation</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {alerts.map((a) => (
              <tr key={a.id}>
                <td>{a.userName ?? `#${a.userId}`}</td>
                <td>
                  {a.auctionId === null ? (
                    '—'
                  ) : (
                    <Link to={`/auctions/${a.auctionId}`}>
                      {a.auctionTitle ?? `#${a.auctionId}`}
                    </Link>
                  )}
                </td>
                <td>{a.score.toFixed(2)}</td>
                <td className="explanation">{a.explanation ?? '—'}</td>
                <td className="row">
                  {a.leadingBidId != null && (
                    <button
                      type="button"
                      disabled={busyId === a.id}
                      onClick={() =>
                        void act(a.id, () =>
                          apiFetch(`/admin/bids/${a.leadingBidId}/cancel`, { method: 'POST' }),
                        )
                      }
                    >
                      Cancel bid
                    </button>
                  )}
                  <button
                    type="button"
                    className="danger"
                    disabled={busyId === a.id}
                    onClick={() =>
                      void act(a.id, () =>
                        apiFetch(`/admin/users/${a.userId}/suspend`, { method: 'POST' }),
                      )
                    }
                  >
                    Suspend
                  </button>
                  <button
                    type="button"
                    disabled={busyId === a.id}
                    onClick={() =>
                      void act(a.id, () =>
                        apiFetch(`/admin/fraud-alerts/${a.id}/dismiss`, { method: 'POST' }),
                      )
                    }
                  >
                    Dismiss
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
