import { SetMetadata } from '@nestjs/common';

export interface RateLimitOptions {
  /** Key prefix, e.g. 'login'. The full key is prefix + client. */
  prefix: string;
  /** Maximum hits inside the window. */
  max: number;
  /** Window length in milliseconds. */
  windowMs: number;
  /**
   * Optional request-body field to limit per value as well as per
   * IP (e.g. 'email' on login, so one address cannot be hammered
   * from many IPs). The value is lowercased and trimmed.
   */
  bodyField?: string;
}

export const RATE_LIMIT_KEY = 'borrowbox:rate-limit';

/** Attach a rate limit to a route handler (blueprint §5.1, §12.5). */
export const RateLimit = (options: RateLimitOptions): MethodDecorator =>
  SetMetadata(RATE_LIMIT_KEY, options);
