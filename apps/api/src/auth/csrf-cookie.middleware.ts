import { Injectable, type NestMiddleware } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { Env } from '../config/env.validation';
import { csrfCookieOptions } from './cookies';
import { CSRF_COOKIE } from './csrf.guard';
import { SESSION_COOKIE } from './session-auth.guard';

/**
 * Issues the CSRF cookie for unauthenticated requests that do not
 * have one yet (the login/registration forms need a token before
 * any session exists).
 *
 * Authenticated requests are left alone: their CSRF token was
 * issued together with the session at login/registration/refresh,
 * and overwriting it here would break the session binding checked
 * by the CSRF guard. If an authenticated client lost its CSRF
 * cookie, its mutations fail closed with 403 until it logs in again.
 */
@Injectable()
export class CsrfCookieMiddleware implements NestMiddleware {
  constructor(private readonly config: ConfigService<Env, true>) {}

  use(req: Request, res: Response, next: NextFunction): void {
    const hasSessionCookie =
      typeof req.cookies?.[SESSION_COOKIE] === 'string' && req.cookies[SESSION_COOKIE] !== '';
    const hasCsrfCookie =
      typeof req.cookies?.[CSRF_COOKIE] === 'string' && req.cookies[CSRF_COOKIE] !== '';
    if (!hasSessionCookie && !hasCsrfCookie) {
      const isProduction = this.config.get('NODE_ENV', { infer: true }) === 'production';
      const ttlDays = this.config.get('SESSION_TTL_DAYS', { infer: true });
      res.cookie(
        CSRF_COOKIE,
        randomBytes(32).toString('hex'),
        csrfCookieOptions(isProduction, ttlDays),
      );
    }
    next();
  }
}
