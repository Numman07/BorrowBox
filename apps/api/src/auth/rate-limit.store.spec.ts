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
});
