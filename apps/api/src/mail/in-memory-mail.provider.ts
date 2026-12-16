import { Injectable } from '@nestjs/common';
import {
  MailService,
  type PasswordResetEmailInput,
  type GenericEmailInput,
  type VerificationEmailInput,
} from './mail.service';

/**
 * In-memory mail provider for tests: captures every sent email in
 * an array the test can read (to extract verification/reset tokens
 * without touching the filesystem or a real SMTP server).
 */
@Injectable()
export class InMemoryMailProvider extends MailService {
  readonly verificationEmails: VerificationEmailInput[] = [];
  readonly passwordResetEmails: PasswordResetEmailInput[] = [];
  readonly emails: GenericEmailInput[] = [];

  sendVerificationEmail(input: VerificationEmailInput): Promise<void> {
    this.verificationEmails.push(input);
    return Promise.resolve();
  }

  sendPasswordResetEmail(input: PasswordResetEmailInput): Promise<void> {
    this.passwordResetEmails.push(input);
    return Promise.resolve();
  }

  sendEmail(input: GenericEmailInput): Promise<void> {
    this.emails.push(input);
    return Promise.resolve();
  }

  clear(): void {
    this.verificationEmails.length = 0;
    this.passwordResetEmails.length = 0;
    this.emails.length = 0;
  }
}
