import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useSocket } from './socket';
import {
  estimateOffset,
  parseSkewMs,
  pushSample,
  remainingMs as computeRemaining,
  serverNowMs,
  type OffsetEstimate,
  type PingSample,
} from './time';

const SKEW_STORAGE_KEY = 'auctionverse.clockSkewMs';

/** The client pings the server clock every 30 s (§7.3, configurable in the architecture). */
export const PING_INTERVAL_MS = 30_000;

function readStoredSkew(): number {
  try {
    return parseSkewMs(localStorage.getItem(SKEW_STORAGE_KEY));
  } catch {
    return 0;
  }
}

function persistSkew(value: number): void {
  try {
    localStorage.setItem(SKEW_STORAGE_KEY, String(value));
  } catch {
    /* storage unavailable; the skew still applies for this page load */
  }
}

export interface ClockContextValue {
  /** Dev clock-skew setting in ms (P4.5, T-5). Shifts the client clock; the offset cancels it. */
  skewMs: number;
  setSkewMs(value: number): void;
  offsetMs: number;
  rttMs: number | null;
  sampleCount: number;
  instanceId: string | null;
  /** Estimated server time (epoch ms) right now. */
  now(): number;
  /** Remaining ms until an ISO deadline in server time, or null when there is no deadline. */
  remaining(endsAtIso: string | null): number | null;
}

const ClockContext = createContext<ClockContextValue | null>(null);

/**
 * NTP-style clock sync (§7.3, K6). Requests `time:ping` on connect and every 30 s, keeps the
 * lowest-RTT estimate among the last 5 samples, and exposes server time and remaining time to the
 * countdown. The countdown is display-only; the server decides bid validity (§7.1).
 */
export function ClockProvider({ children }: { children: ReactNode }) {
  const socket = useSocket();
  const samples = useRef<PingSample[]>([]);
  const [offset, setOffset] = useState<OffsetEstimate | null>(null);
  const [sampleCount, setSampleCount] = useState(0);
  const [instanceId, setInstanceId] = useState<string | null>(null);

  const [skewMs, setSkewMsState] = useState<number>(() => {
    const raw = new URLSearchParams(window.location.search).get('clockSkewMs');
    if (raw !== null) {
      // A present (even invalid) query param wins over the stored value (EC-P4-09).
      const value = parseSkewMs(raw);
      persistSkew(value);
      return value;
    }
    return readStoredSkew();
  });

  const setSkewMs = useCallback((value: number) => {
    const safe = Number.isFinite(value) ? Math.trunc(value) : 0;
    persistSkew(safe);
    setSkewMsState(safe);
  }, []);

  useEffect(() => {
    if (!socket) {
      samples.current = [];
      setOffset(null);
      setSampleCount(0);
      setInstanceId(null);
      return;
    }
    const ping = () => {
      const t0 = Date.now();
      socket.emit(
        'time:ping',
        { t0 },
        (ack: { t0: number; serverNow: number; instanceId: string }) => {
          if (!ack || typeof ack.serverNow !== 'number') return;
          samples.current = pushSample(samples.current, {
            t0,
            t1: Date.now(),
            serverNow: ack.serverNow,
          });
          setOffset(estimateOffset(samples.current));
          setSampleCount(samples.current.length);
          setInstanceId(ack.instanceId);
        },
      );
    };
    const onConnect = () => {
      // Fresh connection: drop stale samples, take a clean estimate.
      samples.current = [];
      setSampleCount(0);
      ping();
    };
    socket.on('connect', onConnect);
    if (socket.connected) onConnect();
    const interval = window.setInterval(() => {
      if (socket.connected) ping();
    }, PING_INTERVAL_MS);
    return () => {
      socket.off('connect', onConnect);
      window.clearInterval(interval);
    };
  }, [socket]);

  const offsetMs = offset?.offsetMs ?? 0;

  const now = useCallback(() => serverNowMs(Date.now(), skewMs, offsetMs), [skewMs, offsetMs]);

  const remaining = useCallback(
    (endsAtIso: string | null): number | null => {
      if (!endsAtIso) return null;
      const endsAtMs = new Date(endsAtIso).getTime();
      if (Number.isNaN(endsAtMs)) return null;
      return computeRemaining(endsAtMs, Date.now(), skewMs, offsetMs);
    },
    [skewMs, offsetMs],
  );

  const value = useMemo<ClockContextValue>(
    () => ({
      skewMs,
      setSkewMs,
      offsetMs,
      rttMs: offset?.rttMs ?? null,
      sampleCount,
      instanceId,
      now,
      remaining,
    }),
    [skewMs, setSkewMs, offsetMs, offset, sampleCount, instanceId, now, remaining],
  );

  return <ClockContext.Provider value={value}>{children}</ClockContext.Provider>;
}

export function useClock(): ClockContextValue {
  const ctx = useContext(ClockContext);
  if (!ctx) throw new Error('useClock must be used within a ClockProvider');
  return ctx;
}
