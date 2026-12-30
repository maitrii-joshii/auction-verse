import { describe, expect, it } from 'vitest';
import {
  MAX_PING_SAMPLES,
  decideUpdate,
  estimateOffset,
  offsetOf,
  parseSkewMs,
  pushSample,
  remainingMs,
  rttOf,
  serverNowMs,
  type PingSample,
} from './time';

/** Builds a ping sample for a client whose clock includes `skewMs`. */
function sample(opts: {
  midpoint: number;
  rtt: number;
  serverNow: number;
  skew: number;
}): PingSample {
  const { midpoint, rtt, serverNow, skew } = opts;
  return {
    t0: midpoint - rtt / 2 + skew,
    t1: midpoint + rtt / 2 + skew,
    serverNow,
  };
}

describe('parseSkewMs (EC-P4-09)', () => {
  it('keeps valid integers, including negatives', () => {
    expect(parseSkewMs('120000')).toBe(120_000);
    expect(parseSkewMs('-120000')).toBe(-120_000);
    expect(parseSkewMs('0')).toBe(0);
  });

  it('treats a non-numeric, empty or missing value as 0', () => {
    expect(parseSkewMs('abc')).toBe(0);
    expect(parseSkewMs('')).toBe(0);
    expect(parseSkewMs('   ')).toBe(0);
    expect(parseSkewMs(null)).toBe(0);
    expect(parseSkewMs(undefined)).toBe(0);
  });

  it('truncates fractional input', () => {
    expect(parseSkewMs('1.9')).toBe(1);
  });
});

describe('sample maths', () => {
  it('computes round-trip time and offset of a single sample', () => {
    const s = sample({ midpoint: 1_000_000, rtt: 40, serverNow: 1_000_005, skew: 0 });
    expect(rttOf(s)).toBe(40);
    expect(offsetOf(s)).toBe(5);
  });
});

describe('pushSample', () => {
  it(`keeps only the last ${MAX_PING_SAMPLES} samples`, () => {
    let samples: PingSample[] = [];
    // rtt: 0 so t0 === midpoint, making the dropped/kept samples easy to identify.
    for (let i = 0; i < 7; i++) {
      samples = pushSample(samples, sample({ midpoint: i, rtt: 0, serverNow: i, skew: 0 }));
    }
    expect(samples).toHaveLength(MAX_PING_SAMPLES);
    expect(samples[0].t0).toBe(2); // samples 0 and 1 were dropped
    expect(samples[4].t0).toBe(6);
  });
});

describe('estimateOffset (EC-P4-02)', () => {
  it('returns null with no samples', () => {
    expect(estimateOffset([])).toBeNull();
  });

  it('uses the lowest-RTT sample among the kept ones', () => {
    const samples: PingSample[] = [
      { t0: 0, t1: 100, serverNow: 1_050 }, // rtt 100, offset 1000
      { t0: 0, t1: 10, serverNow: 1_005 }, // rtt 10,  offset 1000
      { t0: 0, t1: 50, serverNow: 1_025 }, // rtt 50,  offset 1000
    ];
    const est = estimateOffset(samples);
    expect(est).not.toBeNull();
    expect(est!.rttMs).toBe(10);
    expect(est!.offsetMs).toBe(1000);
  });
});

describe('clock skew cancellation (EV-P4-01)', () => {
  it('cancels the skew so a skewed client sees the same server time', () => {
    const realNow = 2_000_000;
    const skew = 120_000; // +2 minutes, the demo value
    const skewed = sample({ midpoint: realNow, rtt: 40, serverNow: realNow, skew });
    const plain = sample({ midpoint: realNow, rtt: 40, serverNow: realNow, skew: 0 });

    const skewedOffset = estimateOffset([skewed])!.offsetMs;
    const plainOffset = estimateOffset([plain])!.offsetMs;

    // The skew appears in t0/t1, so the estimated offset is -skew.
    expect(skewedOffset).toBe(-skew);
    expect(plainOffset).toBe(0);

    // Both estimates map the client clock back to the same server time.
    expect(serverNowMs(realNow, skew, skewedOffset)).toBe(realNow);
    expect(serverNowMs(realNow, 0, plainOffset)).toBe(realNow);
  });

  it('produces the same remaining time for skewed and unskewed clients', () => {
    const realNow = 2_000_000;
    const endsAt = realNow + 60_000;
    const skew = 120_000;
    const skewedOffset = estimateOffset([
      sample({ midpoint: realNow, rtt: 40, serverNow: realNow, skew }),
    ])!.offsetMs;

    const skewedRemaining = remainingMs(endsAt, realNow, skew, skewedOffset);
    const plainRemaining = remainingMs(endsAt, realNow, 0, 0);

    expect(skewedRemaining).toBe(60_000);
    expect(plainRemaining).toBe(60_000);
  });

  it('goes negative once the deadline has passed (display only)', () => {
    expect(remainingMs(1_000, 2_000, 0, 0)).toBe(-1000);
  });
});

describe('decideUpdate (EC-P2-11, §9)', () => {
  it('applies the first update before any snapshot is known', () => {
    expect(decideUpdate(null, 3)).toBe('APPLY');
  });

  it('applies the next expected version', () => {
    expect(decideUpdate(4, 5)).toBe('APPLY');
  });

  it('ignores a stale or duplicate version', () => {
    expect(decideUpdate(4, 4)).toBe('IGNORE');
    expect(decideUpdate(4, 2)).toBe('IGNORE');
  });

  it('requests a resync when there is a version gap', () => {
    expect(decideUpdate(4, 6)).toBe('RESYNC');
    expect(decideUpdate(4, 99)).toBe('RESYNC');
  });
});
