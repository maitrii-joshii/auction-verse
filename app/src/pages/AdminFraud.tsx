import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, apiFetch } from '../lib/api';
import type { AdminFraudAlert, AdminFraudSignal } from '../lib/types';

/**
 * `/admin/fraud` (P5.9, EV-P5-24): OPEN alerts with score, signals and a plain-language explanation,
 * plus the admin actions: cancel the user's latest bid (LIVE auctions only), suspend/reinstate the
 * account and dismiss the alert.
 */
export function AdminFraud() {
  const [alerts, setAlerts] = useState<AdminFraudAlert[]>([]);
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch<{ alerts: AdminFraudAlert[] }>('/admin/fraud-alerts');
      setAlerts(res.alerts);
      setUnavailable(false);
      setError(null);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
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
            The fraud dashboard could not find <code>/api/admin/fraud-alerts</code>. Check that the
            API is running with the P5 build.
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
              <th>Signals</th>
              <th>Explanation</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {alerts.map((a) => (
              <tr key={a.id}>
                <td>{a.userName}</td>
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
                <td className="signals">{signalText(a.signals)}</td>
                <td className="explanation">{a.explanation}</td>
                <td className="row">
                  {a.leadingBidId != null && a.auctionStatus === 'LIVE' && (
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
                  {a.userStatus === 'SUSPENDED' ? (
                    <button
                      type="button"
                      disabled={busyId === a.id}
                      onClick={() =>
                        void act(a.id, () =>
                          apiFetch(`/admin/users/${a.userId}/reinstate`, { method: 'POST' }),
                        )
                      }
                    >
                      Reinstate
                    </button>
                  ) : (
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
                  )}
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

/** Compact list of the rules that fired, e.g. "R1 (0.35), R5 (0.20)". */
function signalText(signals: AdminFraudSignal[]): string {
  if (!signals || signals.length === 0) return '—';
  return signals.map((s) => `${s.rule} (${s.weight.toFixed(2)})`).join(', ');
}
