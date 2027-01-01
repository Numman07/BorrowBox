import { AuthService } from './auth.service';

describe('AuthService idVerified', () => {
  it('login returns idVerified true for approved identity', async () => {
    const user = {
      id: 'u1',
      email: 'a@b.c',
      displayName: 'A',
      passwordHash: 'h',
      emailVerifiedAt: new Date(),
      role: 'USER',
      status: 'ACTIVE',
      createdAt: new Date(),
    };
    const prisma = {
      user: { findUnique: jest.fn().mockResolvedValue(user) },
      userProfile: { findUnique: jest.fn().mockResolvedValue(null) },
      identityVerification: { findUnique: jest.fn().mockResolvedValue({ status: 'APPROVED' }) },
    };
    const service = new AuthService(
      prisma as never,
      { get: jest.fn() } as never,
      { verify: jest.fn().mockResolvedValue(true) } as never,
      {} as never,
      { create: jest.fn().mockResolvedValue({}) } as never,
      {} as never,
      { recordSuccessfulLogin: jest.fn().mockResolvedValue(undefined) } as never,
    );
    const result = await service.login({ email: 'a@b.c', password: 'x' }, {});
    expect(result?.user.idVerified).toBe(true);
  });
});
