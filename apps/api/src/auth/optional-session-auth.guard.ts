import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { AuthenticatedRequest } from './authenticated-request';
import { SESSION_COOKIE } from './session-auth.guard';
import { SessionService } from './session.service';

/**
 * Optional session authentication guard.
 *
 * Like SessionAuthGuard, but it never rejects: when a valid
 * session cookie is present it attaches the session and user to
 * the request; when there is none (guest) or it is invalid, the
 * request simply continues unauthenticated. Used by public routes
 * that show a little more to the owner (listing availability
 * reasons, non-published listing images) without ever leaking
 * that extra data to anyone else — the service still checks
 * ownership before including it.
 */
@Injectable()
export class OptionalSessionAuthGuard implements CanActivate {
  constructor(private readonly sessions: SessionService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const rawToken = request.cookies?.[SESSION_COOKIE] as string | undefined;
    if (typeof rawToken === 'string' && rawToken !== '') {
      const validated = await this.sessions.validate(rawToken).catch(() => null);
      if (validated !== null) {
        request.session = validated.session;
        request.sessionUser = validated.user;
      }
    }
    return true;
  }
}
