/** Small fixed-window rate limiters. In-process by design: one web service
 *  owns the panel, and binding to localhost keeps the surface tiny. */
export class WindowLimiter {
  private hits = new Map<string, number[]>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly maxKeys = 10_000,
  ) {}

  check(key: string): boolean {
    const now = Date.now();
    const list = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (list.length >= this.limit) {
      this.hits.set(key, list);
      return false;
    }
    list.push(now);
    this.hits.set(key, list);
    if (this.hits.size > this.maxKeys) {
      for (const [k, v] of this.hits) {
        if (!v.length || now - v[v.length - 1]! > this.windowMs) this.hits.delete(k);
      }
    }
    return true;
  }

  retryAfter(key: string): number {
    const list = this.hits.get(key) ?? [];
    const oldest = list[0];
    if (oldest === undefined) return 0;
    return Math.max(0, Math.ceil((this.windowMs - (Date.now() - oldest)) / 1000));
  }

  reset(key: string): void {
    this.hits.delete(key);
  }
}

/** Login: 6 attempts per 5 minutes per IP+user, plus a 15 minute lockout
 *  after 12 failures in an hour. */
export const loginLimiter = new WindowLimiter(6, 5 * 60 * 1000);
export const loginLockout = new WindowLimiter(12, 60 * 60 * 1000);
/** Whole API: 600 requests per minute per address. */
export const globalLimiter = new WindowLimiter(600, 60 * 1000);
