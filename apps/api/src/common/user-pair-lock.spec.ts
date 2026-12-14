import { userPairLockKey } from './user-pair-lock';

describe('user pair lock key', () => {
  it('is identical for both directions of the same pair', () => {
    const a = '00000000-0000-4000-8000-000000000001';
    const b = '00000000-0000-4000-8000-000000000002';
    expect(userPairLockKey(a, b)).toBe(userPairLockKey(b, a));
    expect(userPairLockKey(a, b)).toContain(a);
    expect(userPairLockKey(a, b)).toContain(b);
  });

  it('differs for different pairs', () => {
    const a = '00000000-0000-4000-8000-000000000001';
    const b = '00000000-0000-4000-8000-000000000002';
    const c = '00000000-0000-4000-8000-000000000003';
    expect(userPairLockKey(a, b)).not.toBe(userPairLockKey(a, c));
  });
});
