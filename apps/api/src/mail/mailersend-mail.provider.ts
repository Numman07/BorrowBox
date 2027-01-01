import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.validation';
import {
  MailService,
  type GenericEmailInput,
  type PasswordResetEmailInput,
  type VerificationEmailInput,
} from './mail.service';

/**
 * Mailersend HTTPS API mail provider: real delivery when
 * EMAIL_PROVIDER=mailersend. Some hosts block outbound SMTP ports, so
 * this provider sends through Mailersend's HTTPS API instead. The API
 * key comes from BREVO_API_KEY; the sender is EMAIL_FROM.
 */
@Injectable()
export class MailersendMailProvider extends MailService {
  private readonly logger = new Logger(MailersendMailProvider.name);

  constructor(private readonly config: ConfigService<Env, true>) {
    super();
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
    const apiKey = this.config.get('MAILERSEND_API_KEY', { infer: true });
    const from = this.config.get('EMAIL_FROM', { infer: true });
    const match = /^(.*)<([^>]+)>$/.exec(from.trim());
    const sender =
      match !== null
        ? { name: match[1].trim() || 'BorrowBox', email: match[2].trim() }
        : { name: 'BorrowBox', email: from.trim() };
    try {
      const response = await fetch('https://api.mailersend.com/v1/email', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          from: sender,
          to: [{ email: email.to }],
          subject: email.subject,
          text: email.text,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        throw new Error(`Mailersend API ${response.status}: ${detail.slice(0, 300)}`);
      }
    } catch (error) {
      this.logger.error(
        `Mailersend send failed (${email.subject} to ${email.to}): ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      throw error;
    }
  }
}
