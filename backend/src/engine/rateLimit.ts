/**
 * Per-user sliding-window rate limiter for bid events (§10, EC-P2-13). In memory per instance:
 * it protects the lock from a single abusive client; it is not a correctness mechanism.
 */
export class RateLimiter {
  private readonly hits = new Map<number, number[]>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  /** Returns true if the event is allowed (and records it). */
  allow(userId: number, nowMs: number = Date.now()): boolean {
    const cutoff = nowMs - this.windowMs;
    const recent = (this.hits.get(userId) ?? []).filter((t) => t > cutoff);
    if (recent.length >= this.limit) {
      this.hits.set(userId, recent);
      return false;
    }
    recent.push(nowMs);
    this.hits.set(userId, recent);
    return true;
  }

  /** Drops idle users so the map cannot grow without bound. */
  sweep(nowMs: number = Date.now()): void {
    const cutoff = nowMs - this.windowMs;
    for (const [userId, times] of this.hits) {
      if (times.every((t) => t <= cutoff)) this.hits.delete(userId);
    }
  }
}
