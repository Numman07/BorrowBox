import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import type { AuthenticatedRequest } from './authenticated-request';
import { SessionService } from './session.service';

export const SESSION_COOKIE = 'borrowbox_session';

/**
 * Session authentication guard (blueprint §12.1, §12.2).
 *
 * Reads the HttpOnly session cookie, validates it against the
 * server-side session table (unknown / revoked / expired tokens
 * are rejected), and attaches the session and its user to the
 * request. Users who are no longer ACTIVE lose their sessions
 * (see SessionService.validate). No token is ever trusted from
 * the client beyond the opaque session cookie — never a client-sent
 * userId.
 */
@Injectable()
export class SessionAuthGuard implements CanActivate {
  constructor(private readonly sessions: SessionService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const rawToken = request.cookies?.[SESSION_COOKIE] as string | undefined;
    if (typeof rawToken !== 'string' || rawToken === '') {
      throw new UnauthorizedException({
        code: 'UNAUTHORIZED',
        message: 'You need to log in to do that.',
      });
    }
    const validated = await this.sessions.validate(rawToken);
    if (validated === null) {
      throw new UnauthorizedException({
        code: 'UNAUTHORIZED',
        message: 'Your session has expired. Please log in again.',
      });
    }
    request.session = validated.session;
    request.sessionUser = validated.user;
    return true;
  }
}
