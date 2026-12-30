import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { roleHome } from '../lib/roles';
import type { Role } from '../lib/types';

/** Seeded demo accounts (backend/scripts/seed/users.ts); all share the seed password. */
const DEMO_PASSWORD = 'password123';
const QUICK_PICKS: { email: string; label: string; role: Role }[] = [
  { email: 'seller1@auctionverse.test', label: 'Seller-1', role: 'SELLER' },
  { email: 'seller2@auctionverse.test', label: 'Seller-2', role: 'SELLER' },
  { email: 'bidder1@auctionverse.test', label: 'Bidder-1', role: 'BIDDER' },
  { email: 'bidder2@auctionverse.test', label: 'Bidder-2', role: 'BIDDER' },
  { email: 'bidder3@auctionverse.test', label: 'Bidder-3', role: 'BIDDER' },
  { email: 'admin@auctionverse.test', label: 'Admin', role: 'ADMIN' },
];

/** `/login`: email + password with quick-pick buttons for the seeded demo users (§8, P4.2). */
export function Login() {
  const { user, ready, login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('bidder1@auctionverse.test');
  const [password, setPassword] = useState(DEMO_PASSWORD);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showQuickPick, setShowQuickPick] = useState(false);

  if (ready && user) return <Navigate to={roleHome(user.role)} replace />;

  async function submit(nextEmail: string, nextPassword: string) {
    setBusy(true);
    setError(null);
    try {
      const loggedIn = await login(nextEmail, nextPassword);
      navigate(roleHome(loggedIn.role), { replace: true });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Login failed');
    } finally {
      setBusy(false);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void submit(email, password);
  }

  return (
    <div className="login-page">
      <form className="panel login-form" onSubmit={onSubmit}>
        <h1>AuctionVerse</h1>
        <p className="muted">Sign in with a seeded account.</p>

        <label>
          Email
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="username"
            required
          />
        </label>
        <label>
          Password
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            required
          />
        </label>

        {error && <p className="error">{error}</p>}

        <button type="submit" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>

        <button
          type="button"
          className="quick-pick-toggle"
          disabled={busy}
          aria-expanded={showQuickPick}
          onClick={() => setShowQuickPick((open) => !open)}
        >
          {showQuickPick ? 'Hide test accounts' : 'Quick pick (seeded test accounts)'}
        </button>

        {showQuickPick && (
          <div className="quick-pick-grid">
            {QUICK_PICKS.map((u) => (
              <button
                key={u.email}
                type="button"
                disabled={busy}
                onClick={() => void submit(u.email, DEMO_PASSWORD)}
              >
                {u.label}
                <small>{u.role}</small>
              </button>
            ))}
          </div>
        )}
      </form>
    </div>
  );
}
