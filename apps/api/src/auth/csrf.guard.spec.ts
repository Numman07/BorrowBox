import { ForbiddenException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { CsrfGuard, CSRF_COOKIE, CSRF_HEADER } from './csrf.guard';
import { TokenService } from './tokens.service';

/**
 * CSRF guard (blueprint §12.1, §12.3): double-submit cookie with a
 * session binding. A mutation needs the header token to match the
 * cookie, and — when authenticated — the hash stored on the session
 * row. Safe methods are exempt.
 */
describe('CsrfGuard', () => {
  const tokens = new TokenService();
  const guard = new CsrfGuard(tokens);

  function context(
    method: string,
    headerToken?: string,
    cookieToken?: string,
    session?: { csrfTokenHash: string },
  ): ExecutionContext {
    return {
      switchToHttp: () => ({
        getRequest: () => ({
          method,
          headers: headerToken !== undefined ? { [CSRF_HEADER]: headerToken } : {},
          cookies: cookieToken !== undefined ? { [CSRF_COOKIE]: cookieToken } : {},
          ...(session !== undefined ? { session } : {}),
        }),
      }),
    } as unknown as ExecutionContext;
  }

  function expectForbidden(ctx: ExecutionContext): void {
    try {
      guard.canActivate(ctx);
      throw new Error('expected the guard to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(ForbiddenException);
      const body = (error as ForbiddenException).getResponse() as { code?: string };
      expect(body.code).toBe('CSRF_TOKEN_INVALID');
    }
  }

  it('allows safe methods without any token', () => {
    expect(guard.canActivate(context('GET'))).toBe(true);
    expect(guard.canActivate(context('HEAD'))).toBe(true);
  });

  it('allows a mutation when header and cookie match and there is no session', () => {
    const token = tokens.generate();
    expect(guard.canActivate(context('POST', token, token))).toBe(true);
  });

  it('rejects a mutation with no header token', () => {
    expectForbidden(context('POST', undefined, tokens.generate()));
  });

  it('rejects a mutation with no cookie token', () => {
    expectForbidden(context('POST', tokens.generate(), undefined));
  });

  it('rejects a mutation when header and cookie differ', () => {
    expectForbidden(context('POST', tokens.generate(), tokens.generate()));
  });

  it('allows an authenticated mutation when the token matches the session hash', () => {
    const token = tokens.generate();
    const session = { csrfTokenHash: tokens.hash(token) };
    expect(guard.canActivate(context('PATCH', token, token, session))).toBe(true);
  });

  it('rejects an authenticated mutation when the token does not match the session hash (cookie tossing)', () => {
    const token = tokens.generate();
    const otherToken = tokens.generate();
    // Attacker plants a matching cookie/header pair, but the
    // session was issued with a different CSRF token.
    const session = { csrfTokenHash: tokens.hash(otherToken) };
    expectForbidden(context('DELETE', token, token, session));
  });
});
