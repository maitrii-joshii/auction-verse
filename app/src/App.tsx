import { useEffect, useState } from 'react';

interface Health {
  status: string;
  instanceId: string;
}

/**
 * P0 placeholder shell: proves the SPA is served by Nginx and that /api reaches an API instance.
 * The real screens (login, auctions, auction room, seller, admin) are built in P4.
 */
export function App() {
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json() as Promise<Health>)
      .then(setHealth)
      .catch((e: Error) => setError(e.message));
  }, []);

  return (
    <main className="shell">
      <h1>AuctionVerse</h1>
      <p>AI-powered live auction house. The full interface arrives in Phase 4.</p>
      <p>
        API:{' '}
        {health ? `${health.status} (served by ${health.instanceId})` : (error ?? 'checking...')}
      </p>
    </main>
  );
}
