import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthenticatedRequest } from './authenticated-request';
import { TokenService } from './tokens.service';

export const CSRF_COOKIE = 'borrowbox_csrf';
export const CSRF_HEADER = 'x-csrf-token';

/** State-changing HTTP methods that require a CSRF token. */
const MUTATING_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

/**
 * CSRF protection (blueprint §12.1, §12.3) — double-submit cookie
 * with a session binding.
 *
 * - Every state-changing request must send the CSRF token in the
 *   `X-CSRF-Token` header, matching the `borrowbox_csrf` cookie
 *   (timing-safe compare).
 * - When the request is authenticated, the header token must ALSO
 *   match the hash stored on the session row. An attacker who can
 *   plant a cookie (cookie tossing) still cannot forge a token that
 *   matches the session, because the raw token is only ever issued
 *   together with the session.
 * - Safe methods (GET/HEAD/OPTIONS) are exempt. The CSRF cookie
 *   itself is issued by the CSRF cookie middleware (unauthenticated
 *   requests) and at login/registration/refresh (authenticated).
 */
@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(private readonly tokens: TokenService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!MUTATING_METHODS.has(request.method)) return true;

    const headerToken = request.headers[CSRF_HEADER];
    const cookieToken = request.cookies?.[CSRF_COOKIE] as string | undefined;
    if (typeof headerToken !== 'string' || headerToken === '') {
      throw new ForbiddenException({
        code: 'CSRF_TOKEN_INVALID',
        message: 'Invalid or missing CSRF token.',
      });
    }
    if (typeof cookieToken !== 'string' || !this.tokens.equals(headerToken, cookieToken)) {
      throw new ForbiddenException({
        code: 'CSRF_TOKEN_INVALID',
        message: 'Invalid or missing CSRF token.',
      });
    }
    if (request.session !== undefined) {
      const headerHash = this.tokens.hash(headerToken);
      if (!this.tokens.equals(headerHash, request.session.csrfTokenHash)) {
        throw new ForbiddenException({
          code: 'CSRF_TOKEN_INVALID',
          message: 'Invalid or missing CSRF token.',
        });
      }
    }
    return true;
  }
}
