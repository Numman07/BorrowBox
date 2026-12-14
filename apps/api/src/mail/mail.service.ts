/**
 * Email provider abstraction (blueprint §5.1, §5.6).
 *
 * App functionality must never depend on email delivery: sending a
 * verification or reset email is best-effort, and registration and
 * password reset work (with generic responses) even when no
 * provider is configured. The concrete provider is chosen from
 * EMAIL_PROVIDER: `local` (development outbox), `smtp` (real
 * delivery) or `disabled` (no-op).
 */
export interface VerificationEmailInput {
  to: string;
  displayName: string;
  verifyUrl: string;
}

export interface PasswordResetEmailInput {
  to: string;
  displayName: string;
  resetUrl: string;
}

export abstract class MailService {
  abstract sendVerificationEmail(input: VerificationEmailInput): Promise<void>;
  abstract sendPasswordResetEmail(input: PasswordResetEmailInput): Promise<void>;
}
