import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { AuthenticatedRequest } from './authenticated-request';
import type { SessionUser } from './session.service';

/** The authenticated user attached by {@link SessionAuthGuard}. */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): SessionUser => {
    const request = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    if (request.sessionUser === undefined) {
      throw new Error('CurrentUser used without SessionAuthGuard');
    }
    return request.sessionUser;
  },
);

/** The validated session attached by {@link SessionAuthGuard}. */
export const CurrentSession = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): NonNullable<AuthenticatedRequest['session']> => {
    const request = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    if (request.session === undefined) {
      throw new Error('CurrentSession used without SessionAuthGuard');
    }
    return request.session;
  },
);

/**
 * The user attached by {@link SessionAuthGuard} or
 * OptionalSessionAuthGuard — null for guests. Never throws.
 */
export const OptionalCurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): SessionUser | null => {
    const request = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    return request.sessionUser ?? null;
  },
);
