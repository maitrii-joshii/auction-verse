import { useState } from 'react';
import { useClock } from '../lib/clock';

/**
 * Dev clock-skew overlay (P4.5, T-5, EV-P4-01/02/09). Shows the skew the client applies, the
 * estimated server offset and the round-trip time, and lets the demo set a skew (±2 minutes) that
 * is stored in localStorage. Because the offset is estimated against the real server clock, the
 * offset cancels the skew, so a skewed window shows the same countdown as an unskewed one.
 */
export function ClockOverlay() {
  const { skewMs, setSkewMs, offsetMs, rttMs, sampleCount, instanceId } = useClock();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(String(skewMs));

  if (!open) {
    return (
      <button className="clock-toggle" type="button" onClick={() => setOpen(true)}>
        ⏱ clock{skewMs !== 0 ? ` (skew ${skewMs}ms)` : ''}
      </button>
    );
  }

  return (
    <aside className="clock-overlay" aria-label="Clock debug overlay">
      <header>
        <strong>Clock sync</strong>
        <button type="button" onClick={() => setOpen(false)} aria-label="Close">
          ×
        </button>
      </header>

      <dl>
        <dt>skew</dt>
        <dd>{skewMs} ms</dd>
        <dt>offset</dt>
        <dd>{offsetMs.toFixed(1)} ms</dd>
        <dt>rtt</dt>
        <dd>{rttMs === null ? '—' : `${rttMs} ms`}</dd>
        <dt>samples</dt>
        <dd>{sampleCount}</dd>
        <dt>instance</dt>
        <dd>{instanceId ?? '—'}</dd>
      </dl>

      <div className="clock-controls">
        <input
          type="number"
          step="1000"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          aria-label="Clock skew in milliseconds"
        />
        <button type="button" onClick={() => setSkewMs(Number(draft))}>
          Apply
        </button>
      </div>
      <div className="clock-presets">
        <button type="button" onClick={() => apply(setSkewMs, setDraft, 120_000)}>
          +2 min
        </button>
        <button type="button" onClick={() => apply(setSkewMs, setDraft, -120_000)}>
          −2 min
        </button>
        <button type="button" onClick={() => apply(setSkewMs, setDraft, 0)}>
          reset
        </button>
      </div>
    </aside>
  );
}

function apply(
  setSkewMs: (value: number) => void,
  setDraft: (value: string) => void,
  value: number,
): void {
  setDraft(String(value));
  setSkewMs(value);
}
