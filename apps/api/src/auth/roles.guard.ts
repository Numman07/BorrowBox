import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { UserRole } from '../generated/prisma/client';
import type { AuthenticatedRequest } from './authenticated-request';
import { ROLES_KEY } from './roles.decorator';

/**
 * Role-based access control (blueprint §12.2).
 *
 * Routes without @Roles are open to any authenticated user (the
 * guard allows them). Routes with @Roles require the session user's
 * role to be one of the listed roles, otherwise 403. The guard
 * fails closed when there is no authenticated user.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<UserRole[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (required === undefined || required.length === 0) return true;
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = request.sessionUser;
    if (user === undefined) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'You do not have access to this.',
      });
    }
    if (!required.includes(user.role)) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'You do not have access to this.',
      });
    }
    return true;
  }
}
