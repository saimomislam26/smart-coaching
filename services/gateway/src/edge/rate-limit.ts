export interface RateRule { windowMs: number; max: number }

/** Fixed-window counter in memory (single gateway instance). Swap for Redis when running several replicas. */
export class RateLimiter {
  private hits = new Map<string, { count: number; resetAt: number }>();
  constructor(private now: () => number = Date.now) {}

  /** Returns 0 when allowed, otherwise the seconds to wait. */
  check(key: string, rule: RateRule): number {
    const t = this.now();
    if (this.hits.size > 10_000) this.sweep(t);
    const h = this.hits.get(key);
    if (!h || h.resetAt <= t) { this.hits.set(key, { count: 1, resetAt: t + rule.windowMs }); return 0; }
    if (h.count >= rule.max) return Math.max(1, Math.ceil((h.resetAt - t) / 1000));
    h.count++;
    return 0;
  }
  private sweep(t: number) { for (const [k, v] of this.hits) if (v.resetAt <= t) this.hits.delete(k); }
}
