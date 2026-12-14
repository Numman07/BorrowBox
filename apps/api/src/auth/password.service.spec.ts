import { PasswordService, PASSWORD_HASH_COST } from './password.service';

/**
 * Password hashing (blueprint §12.1, §13): bcrypt, cost 12.
 * The hash must never be reversible to the password, and a wrong
 * password must fail. The dummy comparison used on the login path
 * must not accept any password.
 */
describe('PasswordService', () => {
  const service = new PasswordService();
  const password = 'CorrectHorseBatteryStaple1';

  it('hashes with bcrypt cost 12 and verifies the same password', async () => {
    const hash = await service.hash(password);
    expect(hash).toMatch(/^\$2[ab]\$12\$/);
    expect(PASSWORD_HASH_COST).toBe(12);
    expect(await service.verify(password, hash)).toBe(true);
  });

  it('rejects a wrong password', async () => {
    const hash = await service.hash(password);
    expect(await service.verify('WrongPassword12345', hash)).toBe(false);
    expect(await service.verify('', hash)).toBe(false);
  });

  it('produces a different hash each time (salted)', async () => {
    const first = await service.hash(password);
    const second = await service.hash(password);
    expect(first).not.toBe(second);
    expect(await service.verify(password, first)).toBe(true);
    expect(await service.verify(password, second)).toBe(true);
  });

  it('verifyDummy never accepts a normal password', async () => {
    // The dummy comparison exists only so the login path takes the
    // same time when the account does not exist; its result is
    // discarded by the login flow. (The dummy string itself would
    // verify against its own hash by construction — no real user
    // password is that string, and the result is never used.)
    expect(await service.verifyDummy(password)).toBe(false);
    expect(await service.verifyDummy('some-other-password-123')).toBe(false);
  });
});
