import type { CookieOptions } from 'express';
import { CSRF_COOKIE } from './csrf.guard';
import { SESSION_COOKIE } from './session-auth.guard';

/**
 * Cookie settings, shared by the CSRF middleware and the auth
 * controller (blueprint §12.1).
 *
 * - Session cookie: HttpOnly (never readable by JavaScript),
 *   SameSite=Lax, Secure in production, scoped to the site root.
 * - CSRF cookie: readable by JavaScript (the frontend must send
 *   its value in the X-CSRF-Token header), SameSite=Lax, Secure in
 *   production. It is a random token, not a session — knowing it
 *   alone grants nothing.
 */
export function sessionCookieOptions(isProduction: boolean, ttlDays: number): CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProduction,
    path: '/',
    maxAge: ttlDays * 24 * 60 * 60 * 1000,
  };
}

export function csrfCookieOptions(isProduction: boolean, ttlDays: number): CookieOptions {
  return {
    httpOnly: false,
    sameSite: 'lax',
    secure: isProduction,
    path: '/',
    maxAge: ttlDays * 24 * 60 * 60 * 1000,
  };
}

/** Set both auth cookies after login, registration or refresh. */
export function setAuthCookies(
  res: { cookie: (name: string, value: string, options: CookieOptions) => void },
  isProduction: boolean,
  ttlDays: number,
  rawSessionToken: string,
  rawCsrfToken: string,
): void {
  res.cookie(SESSION_COOKIE, rawSessionToken, sessionCookieOptions(isProduction, ttlDays));
  res.cookie(CSRF_COOKIE, rawCsrfToken, csrfCookieOptions(isProduction, ttlDays));
}

/** Clear both auth cookies (logout, deletion request). */
export function clearAuthCookies(res: {
  clearCookie: (name: string, options: CookieOptions) => void;
}): void {
  res.clearCookie(SESSION_COOKIE, { path: '/' });
  res.clearCookie(CSRF_COOKIE, { path: '/' });
}
