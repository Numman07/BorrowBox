import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport, type Transporter } from 'nodemailer';
import type { Env } from '../config/env.validation';
import {
  MailService,
  type PasswordResetEmailInput,
  type GenericEmailInput,
  type VerificationEmailInput,
} from './mail.service';

/**
 * SMTP mail provider: real delivery when EMAIL_PROVIDER=smtp.
 * Credentials come from SMTP_HOST/SMTP_PORT/SMTP_USER/SMTP_PASS;
 * the sender address is EMAIL_FROM. A send failure is logged and
 * rethrown so the caller can decide (registration still succeeds —
 * email delivery must never break the app).
 */
@Injectable()
export class SmtpMailProvider extends MailService {
  private readonly logger = new Logger(SmtpMailProvider.name);
  private readonly transporter: Transporter;

  constructor(private readonly config: ConfigService<Env, true>) {
    super();
    const host = config.get('SMTP_HOST', { infer: true });
    const port = config.get('SMTP_PORT', { infer: true });
    const user = config.get('SMTP_USER', { infer: true });
    const pass = config.get('SMTP_PASS', { infer: true });
    this.transporter = createTransport({
      host,
      port,
      secure: port === 465,
      requireTLS: port !== 465,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
      ...(user !== '' ? { auth: { user, pass } } : {}),
    });
  }

  async sendVerificationEmail(input: VerificationEmailInput): Promise<void> {
    await this.send({
      to: input.to,
      subject: 'Verify your BorrowBox email',
      text: [
        `Hi ${input.displayName},`,
        '',
        'Welcome to BorrowBox! Please verify your email address by opening this link:',
        '',
        input.verifyUrl,
        '',
        'The link expires in 24 hours and can only be used once.',
        'If you did not create a BorrowBox account, you can ignore this email.',
      ].join('\n'),
    });
  }

  async sendPasswordResetEmail(input: PasswordResetEmailInput): Promise<void> {
    await this.send({
      to: input.to,
      subject: 'Reset your BorrowBox password',
      text: [
        `Hi ${input.displayName},`,
        '',
        'Someone asked to reset the password for your BorrowBox account. Open this link to choose a new password:',
        '',
        input.resetUrl,
        '',
        'The link expires in 1 hour and can only be used once.',
        'If you did not ask for a reset, you can ignore this email — your password will not change.',
      ].join('\n'),
    });
  }

  async sendEmail(input: GenericEmailInput): Promise<void> {
    await this.send(input);
  }

  private async send(email: { to: string; subject: string; text: string }): Promise<void> {
    const from = this.config.get('EMAIL_FROM', { infer: true });
    try {
      await this.transporter.sendMail({ from: from !== '' ? from : undefined, ...email });
    } catch (error) {
      this.logger.error(
        `SMTP send failed (${email.subject} to ${email.to}): ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      throw error;
    }
  }
}
