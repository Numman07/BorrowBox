import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { AdminMfaGuard } from './mfa.guard';
import type { MfaService } from './mfa.service';

function contextFor(role: string, mfaVerifiedAt: Date | null): ExecutionContext {
  const request = {
    sessionUser: { id: 'user-1', role },
    session: { mfaVerifiedAt },
  };
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

describe('AdminMfaGuard', () => {
  const mfa = {
    hasConfirmedCredential: jest.fn(),
  } as unknown as MfaService;
  const guard = new AdminMfaGuard(mfa);

  beforeEach(() => jest.clearAllMocks());

  it('lets ordinary members through', async () => {
    await expect(guard.canActivate(contextFor('USER', null))).resolves.toBe(true);
  });

  it('blocks a moderator without MFA enrollment', async () => {
    (mfa.hasConfirmedCredential as jest.Mock).mockResolvedValue(false);
    await expect(guard.canActivate(contextFor('MODERATOR', null))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('blocks an admin who has not completed the MFA challenge', async () => {
    (mfa.hasConfirmedCredential as jest.Mock).mockResolvedValue(true);
    await expect(guard.canActivate(contextFor('ADMIN', null))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('lets staff through after MFA verification', async () => {
    await expect(guard.canActivate(contextFor('MODERATOR', new Date()))).resolves.toBe(true);
    await expect(guard.canActivate(contextFor('ADMIN', new Date()))).resolves.toBe(true);
  });
});
