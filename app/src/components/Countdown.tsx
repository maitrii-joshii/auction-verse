import { useEffect, useState } from 'react';
import { useClock } from '../lib/clock';
import { formatRemaining } from '../lib/format';

/**
 * Live countdown from an absolute `endsAt` plus the estimated client offset (§7.3). Redrawn every
 * 250 ms. Display-only: reaching 00:00 never shows a winner — that comes from `auction:ended`
 * (EC-P4-03). An extension moves `endsAt`, so the countdown jumps up (EC-P4-04).
 */
export function Countdown({ endsAt, ended = false }: { endsAt: string | null; ended?: boolean }) {
  const clock = useClock();
  const [, tick] = useState(0);

  useEffect(() => {
    const id = window.setInterval(() => tick((n) => n + 1), 250);
    return () => window.clearInterval(id);
  }, []);

  if (ended) return <span className="countdown ended">ended</span>;
  if (!endsAt) return <span className="countdown">—</span>;

  const remaining = clock.remaining(endsAt) ?? 0;
  return (
    <span className={`countdown${remaining <= 0 ? ' due' : ''}`}>{formatRemaining(remaining)}</span>
  );
}
