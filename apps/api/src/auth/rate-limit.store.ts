import { Injectable } from '@nestjs/common';

/**
 * In-memory sliding-window rate-limit store (blueprint §5.1, §12.5).
 *
 * Per process: one Node instance keeps one store. That is correct
 * for the MVP (single API process), and the store is an injectable
 * provider so a distributed store (Redis) can replace it later
 * without changing the guard. Tests reset it between cases.
 */
@Injectable()
export class RateLimitStore {
  private readonly hits = new Map<string, number[]>();

  /**
   * Record a hit for `key` and report whether it is within the
   * limit. Returns `retryAfterSeconds` (rounded up) when the
   * limit is exceeded, for the 429 response and Retry-After header.
   */
  check(
    key: string,
    max: number,
    windowMs: number,
  ): { allowed: boolean; retryAfterSeconds: number } {
    const now = Date.now();
    const cutoff = now - windowMs;
    const existing = this.hits.get(key) ?? [];
    const recent = existing.filter((t) => t > cutoff);
    if (recent.length >= max) {
      const oldest = recent[0];
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      this.hits.set(key, recent);
      return { allowed: false, retryAfterSeconds };
    }
    recent.push(now);
    this.hits.set(key, recent);
    // Keep the map bounded: drop keys that have gone quiet.
    if (this.hits.size > 10000) this.prune(cutoff);
    return { allowed: true, retryAfterSeconds: 0 };
  }

  /** Remove every recorded hit (tests only). */
  clear(): void {
    this.hits.clear();
  }

  private prune(cutoff: number): void {
    for (const [key, times] of this.hits) {
      const recent = times.filter((t) => t > cutoff);
      if (recent.length === 0) this.hits.delete(key);
      else this.hits.set(key, recent);
    }
  }
}
