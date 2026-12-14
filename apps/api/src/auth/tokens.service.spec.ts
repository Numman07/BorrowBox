import { TokenService } from './tokens.service';

/**
 * Opaque tokens (blueprint §12.1): 32 random bytes as 64 hex
 * characters, stored only as SHA-256 hashes, compared timing-safe.
 */
describe('TokenService', () => {
  const service = new TokenService();

  it('generates 64-character hex tokens, unique each time', () => {
    const first = service.generate();
    const second = service.generate();
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(second).toMatch(/^[0-9a-f]{64}$/);
    expect(first).not.toBe(second);
  });

  it('hashes deterministically to a 64-character hex digest', () => {
    const token = service.generate();
    const first = service.hash(token);
    const second = service.hash(token);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(first).toBe(second);
    expect(first).not.toBe(token);
    expect(service.hash(service.generate())).not.toBe(first);
  });

  it('equals is timing-safe and returns false for different lengths', () => {
    const token = service.generate();
    expect(service.equals(token, token)).toBe(true);
    expect(service.equals(token, service.generate())).toBe(false);
    expect(service.equals(token, token.slice(0, 32))).toBe(false);
    expect(service.equals('', '')).toBe(true);
  });
});
