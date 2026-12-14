import { RateLimitStore } from './rate-limit.store';

/**
 * Sliding-window rate-limit store (blueprint §5.1, §12.5).
 * A key is allowed up to `max` hits inside the window; the first
 * hit past the limit is rejected with a positive retry-after, and
 * hits expire when the window passes.
 */
describe('RateLimitStore', () => {
  let store: RateLimitStore;

  beforeEach(() => {
    store = new RateLimitStore();
  });

  it('allows up to max hits, then rejects with a retry-after', () => {
    const windowMs = 15 * 60 * 1000;
    for (let i = 0; i < 5; i++) {
      expect(store.check('login:ip:127.0.0.1', 5, windowMs).allowed).toBe(true);
    }
    const rejected = store.check('login:ip:127.0.0.1', 5, windowMs);
    expect(rejected.allowed).toBe(false);
    expect(rejected.retryAfterSeconds).toBeGreaterThan(0);
    expect(rejected.retryAfterSeconds).toBeLessThanOrEqual(15 * 60);
  });

  it('tracks keys independently', () => {
    const windowMs = 60 * 60 * 1000;
    for (let i = 0; i < 5; i++) {
      store.check('login:email:a@borrowbox.local', 5, windowMs);
    }
    expect(store.check('login:email:a@borrowbox.local', 5, windowMs).allowed).toBe(false);
    expect(store.check('login:email:b@borrowbox.local', 5, windowMs).allowed).toBe(true);
  });

  it('allows again after the window passes', () => {
    jest.useFakeTimers();
    try {
      jest.setSystemTime(new Date('2026-12-12T00:00:00Z'));
      const windowMs = 15 * 60 * 1000;
      for (let i = 0; i < 5; i++) {
        expect(store.check('login:ip:127.0.0.1', 5, windowMs).allowed).toBe(true);
      }
      expect(store.check('login:ip:127.0.0.1', 5, windowMs).allowed).toBe(false);
      jest.setSystemTime(new Date('2026-12-12T00:15:01Z'));
      expect(store.check('login:ip:127.0.0.1', 5, windowMs).allowed).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });

  it('clear() resets every key', () => {
    const windowMs = 60 * 60 * 1000;
    for (let i = 0; i < 5; i++) {
      store.check('register:ip:127.0.0.1', 5, windowMs);
    }
    expect(store.check('register:ip:127.0.0.1', 5, windowMs).allowed).toBe(false);
    store.clear();
    expect(store.check('register:ip:127.0.0.1', 5, windowMs).allowed).toBe(true);
  });

  /**
   * The image-upload limit (60 per minute per IP, follow-up
   * F1) with a synthetic clock: the 61st upload is rejected,
   * the retry-after never exceeds the window, a rejected hit
   * does not extend the window, and uploads are allowed again
   * as the oldest hits slide out — no real uploads or sleeps.
   */
  it('upload limit: 60/min allowed, 61st rejected, resets as the window slides', () => {
    jest.useFakeTimers();
    try {
      jest.setSystemTime(new Date('2026-12-14T00:00:00Z'));
      const key = 'listing-image-upload:ip:127.0.0.1';
      const windowMs = 60 * 1000;
      for (let i = 0; i < 60; i++) {
        expect(store.check(key, 60, windowMs).allowed).toBe(true);
      }
      const rejected = store.check(key, 60, windowMs);
      expect(rejected.allowed).toBe(false);
      expect(rejected.retryAfterSeconds).toBeGreaterThan(0);
      expect(rejected.retryAfterSeconds).toBeLessThanOrEqual(60);

      // Half a window later the limit still holds, and the
      // rejected hit did not push the reset further out.
      jest.setSystemTime(new Date('2026-12-14T00:00:30Z'));
      const stillRejected = store.check(key, 60, windowMs);
      expect(stillRejected.allowed).toBe(false);
      expect(stillRejected.retryAfterSeconds).toBeLessThanOrEqual(30);

      // Once the original hits leave the window, uploads flow
      // again at the full rate.
      jest.setSystemTime(new Date('2026-12-14T00:01:01Z'));
      for (let i = 0; i < 60; i++) {
        expect(store.check(key, 60, windowMs).allowed).toBe(true);
      }
      expect(store.check(key, 60, windowMs).allowed).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  it('a partial slide frees exactly the expired slots', () => {
    jest.useFakeTimers();
    try {
      jest.setSystemTime(new Date('2026-12-14T00:00:00Z'));
      const key = 'listing-image-upload:ip:127.0.0.2';
      const windowMs = 60 * 1000;
      for (let i = 0; i < 10; i++) store.check(key, 60, windowMs);
      jest.setSystemTime(new Date('2026-12-14T00:00:40Z'));
      for (let i = 0; i < 50; i++) store.check(key, 60, windowMs);
      expect(store.check(key, 60, windowMs).allowed).toBe(false);
      // The first 10 hits expire; exactly 10 more fit.
      jest.setSystemTime(new Date('2026-12-14T00:01:01Z'));
      for (let i = 0; i < 10; i++) {
        expect(store.check(key, 60, windowMs).allowed).toBe(true);
      }
      expect(store.check(key, 60, windowMs).allowed).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });
});
