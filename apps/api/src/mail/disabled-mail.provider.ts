import { Injectable, Logger } from '@nestjs/common';
import {
  MailService,
  type PasswordResetEmailInput,
  type GenericEmailInput,
  type VerificationEmailInput,
} from './mail.service';

/**
 * Disabled mail provider (EMAIL_PROVIDER=disabled): sending is a
 * no-op. Registration and password reset still work — the app must
 * never depend on email delivery (blueprint §5.6) — but no
 * verification or reset email leaves the server.
 */
@Injectable()
export class DisabledMailProvider extends MailService {
  private readonly logger = new Logger(DisabledMailProvider.name);

  sendVerificationEmail(input: VerificationEmailInput): Promise<void> {
    this.logger.warn(`Email disabled: verification email for ${input.to} was not sent.`);
    return Promise.resolve();
  }

  sendPasswordResetEmail(input: PasswordResetEmailInput): Promise<void> {
    this.logger.warn(`Email disabled: password reset email for ${input.to} was not sent.`);
    return Promise.resolve();
  }

  sendEmail(input: GenericEmailInput): Promise<void> {
    this.logger.warn(`Email disabled: email "${input.subject}" was not sent.`);
    return Promise.resolve();
  }
}
