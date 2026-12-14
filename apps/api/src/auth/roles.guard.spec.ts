import { ForbiddenException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import { RolesGuard } from './roles.guard';
import { ROLES_KEY } from './roles.decorator';
import type { SessionUser } from './session.service';

/**
 * Role guard (blueprint §12.2): routes without @Roles are open to
 * any authenticated user; routes with @Roles require a listed role
 * and fail closed without an authenticated user.
 */
describe('RolesGuard', () => {
  function buildGuard(required: string[] | undefined): RolesGuard {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(required),
    } as unknown as Reflector;
    return new RolesGuard(reflector);
  }

  function contextWith(user?: SessionUser): ExecutionContext {
    return {
      switchToHttp: () => ({ getRequest: () => ({ sessionUser: user }) }),
      getHandler: () => ({}),
      getClass: () => ({}),
    } as unknown as ExecutionContext;
  }

  const user: SessionUser = {
    id: '00000000-0000-4000-8000-000000000001',
    email: 'user@borrowbox.local',
    displayName: 'User',
    role: 'USER',
    status: 'ACTIVE',
    emailVerifiedAt: null,
  };
  const admin: SessionUser = { ...user, role: 'ADMIN', email: 'admin@borrowbox.local' };

  it('allows a route without @Roles for any authenticated user', () => {
    expect(buildGuard(undefined).canActivate(contextWith(user))).toBe(true);
    expect(buildGuard([]).canActivate(contextWith(user))).toBe(true);
  });

  it('allows a user whose role is listed', () => {
    expect(buildGuard(['USER']).canActivate(contextWith(user))).toBe(true);
    expect(buildGuard(['ADMIN', 'MODERATOR']).canActivate(contextWith(admin))).toBe(true);
  });

  it('rejects a user whose role is not listed with 403 FORBIDDEN', () => {
    expect(() => buildGuard(['ADMIN']).canActivate(contextWith(user))).toThrow(ForbiddenException);
    try {
      buildGuard(['ADMIN']).canActivate(contextWith(user));
    } catch (error) {
      const body = (error as ForbiddenException).getResponse() as { code?: string };
      expect(body.code).toBe('FORBIDDEN');
    }
  });

  it('fails closed when there is no authenticated user', () => {
    expect(() => buildGuard(['ADMIN']).canActivate(contextWith(undefined))).toThrow(
      ForbiddenException,
    );
  });

  it('reads the roles from the reflector metadata key', () => {
    const getAllAndOverride = jest.fn().mockReturnValue(['ADMIN']);
    const reflector = { getAllAndOverride } as unknown as Reflector;
    new RolesGuard(reflector).canActivate(contextWith(admin));
    expect(getAllAndOverride).toHaveBeenCalledWith(
      ROLES_KEY,
      expect.arrayContaining([expect.anything(), expect.anything()]),
    );
  });
});
