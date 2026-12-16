import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mkdir, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { Env } from '../config/env.validation';
import {
  MailService,
  type PasswordResetEmailInput,
  type GenericEmailInput,
  type VerificationEmailInput,
} from './mail.service';

/**
 * Local mail provider (blueprint §5.1): the safe development-only
 * verification method.
 *
 * Each email is written as a JSON file to MAIL_OUTBOX_DIR (one file
 * per email, random UUID name). A developer reads the verification
 * or reset link from the outbox — no real email is ever sent, and
 * no SMTP credentials are needed. This provider is refused in
 * production by the environment validation, so a verification link
 * can never leak to disk on a production host.
 */
@Injectable()
export class LocalMailProvider extends MailService {
  private readonly logger = new Logger(LocalMailProvider.name);

  constructor(private readonly config: ConfigService<Env, true>) {
    super();
  }

  async sendVerificationEmail(input: VerificationEmailInput): Promise<void> {
    await this.write({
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
    await this.write({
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
    await this.write(input);
  }

  private async write(email: { to: string; subject: string; text: string }): Promise<void> {
    const dir = this.config.get('MAIL_OUTBOX_DIR', { infer: true });
    await mkdir(dir, { recursive: true });
    const file = join(dir, `${randomUUID()}.json`);
    await writeFile(
      file,
      JSON.stringify({ ...email, sentAt: new Date().toISOString() }, null, 2),
      'utf8',
    );
    this.logger.log(`Local mail outbox: wrote ${email.subject} for ${email.to}`);
  }
}
