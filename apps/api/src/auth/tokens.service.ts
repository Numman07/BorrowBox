import { Injectable } from '@nestjs/common';
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';

/**
 * Opaque tokens (blueprint §12.1).
 *
 * Every token the server issues (session, CSRF, email verification,
 * password reset) is a 32-byte random value rendered as 64 hex
 * characters. Only the SHA-256 hash is ever stored or compared, so
 * a database read never yields a usable token, and tokens never
 * appear in logs. Comparison is timing-safe.
 */
@Injectable()
export class TokenService {
  /** A fresh random token (64 hex characters). */
  generate(): string {
    return randomBytes(32).toString('hex');
  }

  /** The SHA-256 hex digest of a token — what is stored. */
  hash(token: string): string {
    return createHash('sha256').update(token, 'utf8').digest('hex');
  }

  /** Timing-safe equality for two tokens (or hashes). Returns false
   * instead of throwing when the lengths differ. */
  equals(a: string, b: string): boolean {
    const bufA = Buffer.from(a, 'utf8');
    const bufB = Buffer.from(b, 'utf8');
    if (bufA.length !== bufB.length) return false;
    return timingSafeEqual(bufA, bufB);
  }
}
