import { Injectable } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';

/**
 * Password hashing (blueprint §12.1, §13).
 *
 * Argon2id is the blueprint's preference "where supported", but it
 * needs a native build on every install target (developer laptop,
 * CI, production host). bcryptjs is pure JavaScript, has no build
 * step, and is already in the tree (the seed uses it). With cost 12
 * it is a strong, well-understood choice for this threat model, so
 * the project uses bcrypt with a strong cost factor — the
 * blueprint's explicit fallback. See docs/decisions/auth-sessions.md.
 */
export const PASSWORD_HASH_COST = 12;

/** Minimum / maximum password length (blueprint §13: 12–128). */
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

/** A dummy hash used for constant-time failure when the account
 * does not exist, so login timing does not reveal whether an email
 * is registered. */
const DUMMY_HASH = bcrypt.hashSync('borrowbox-dummy-password-for-timing', PASSWORD_HASH_COST);

@Injectable()
export class PasswordService {
  async hash(password: string): Promise<string> {
    return bcrypt.hash(password, PASSWORD_HASH_COST);
  }

  async verify(password: string, hash: string): Promise<boolean> {
    return bcrypt.compare(password, hash);
  }

  /** Compare against a fixed dummy hash. Used on the login path
   * when no account exists, so the response time does not reveal
   * whether the email is registered. */
  async verifyDummy(password: string): Promise<boolean> {
    return bcrypt.compare(password, DUMMY_HASH);
  }
}
