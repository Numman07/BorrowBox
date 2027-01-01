import {
  CanActivate,
  ExecutionContext,
  HttpStatus,
  Injectable,
  HttpException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { RATE_LIMIT_KEY, type RateLimitOptions } from './rate-limit.decorator';
import { RateLimitStore } from './rate-limit.store';

/**
 * Rate-limit guard (blueprint §5.1, §12.5).
 *
 * Routes opt in with `@RateLimit(...)`. The guard checks a per-IP
 * key and, when `bodyField` is set, a per-value key (e.g. per email
 * on login). Both must allow the request. On exceed it throws a
 * 429 with code RATE_LIMITED and sets the Retry-After header.
 * The response never reveals which of the two keys was exhausted.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly store: RateLimitStore,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    // Routes without @RateLimit still get a generous global
    // per-IP ceiling, so scanning/flooding the API is blocked
    // without affecting normal browsing (3000 requests/minute).
    const options: RateLimitOptions = this.reflector.getAllAndOverride<
      RateLimitOptions | undefined
    >(RATE_LIMIT_KEY, [context.getHandler(), context.getClass()]) ?? {
      prefix: 'global',
      max: 3000,
      windowMs: 60 * 1000,
    };

    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();
    const ip = request.ip ?? 'unknown';

    const keys = [`${options.prefix}:ip:${ip}`];
    if (options.bodyField !== undefined) {
      const raw = (request.body as Record<string, unknown> | undefined)?.[options.bodyField];
      if (typeof raw === 'string' && raw.trim() !== '') {
        keys.push(`${options.prefix}:${options.bodyField}:${raw.trim().toLowerCase()}`);
      }
    }

    let worstRetryAfter = 0;
    for (const key of keys) {
      const result = this.store.check(key, options.max, options.windowMs);
      if (!result.allowed) {
        worstRetryAfter = Math.max(worstRetryAfter, result.retryAfterSeconds);
      }
    }
    if (worstRetryAfter > 0) {
      response.setHeader('Retry-After', String(worstRetryAfter));
      throw new HttpException(
        {
          code: 'RATE_LIMITED',
          message: 'Too many requests. Please try again later.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return true;
  }
}
