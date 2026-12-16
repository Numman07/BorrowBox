import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import type { Env } from '../config/env.validation';
import { MailService } from '../mail/mail.service';
import { PasswordService } from '../auth/password.service';
import { TokenService } from '../auth/tokens.service';
import { AuditService } from '../common/audit.service';

export const EMAIL_CHANGE_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Email change (Phase 11.1). The current address stays the
 * sign-in address until the token sent to the new mailbox is
 * confirmed; the old mailbox gets a notice. Tokens are hashed,
 * single-use and expiring; a new request supersedes the old
 * one; the member can cancel. Confirmation claims the request
 * atomically and rechecks uniqueness inside the transaction,
 * so concurrent claims cannot both win. All sessions are
 * revoked on completion.
 */
@Injectable()
export class EmailChangeService {
  private readonly logger = new Logger(EmailChangeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
  ) {}

  async request(
    userId: string,
    newEmailRaw: string,
    password: string,
  ): Promise<{ pendingEmail: string; expiresAt: string }> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (user === null)
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'User not found.' });
    const matches = await this.passwords.verify(password, user.passwordHash);
    if (!matches) {
      throw new UnauthorizedException({
        code: 'INVALID_CURRENT_PASSWORD',
        message: 'Current password is incorrect.',
      });
    }
    const newEmail = newEmailRaw.trim().toLowerCase();
    if (newEmail === user.email.toLowerCase()) {
      throw new ConflictException({
        code: 'EMAIL_UNCHANGED',
        message: 'That is already your email address.',
      });
    }
    const taken = await this.prisma.user.findUnique({ where: { email: newEmail } });
    if (taken !== null) {
      throw new ConflictException({
        code: 'EMAIL_TAKEN',
        message: 'An account with this email already exists.',
      });
    }
    const rawToken = this.tokens.generate();
    const expiresAt = new Date(Date.now() + EMAIL_CHANGE_TTL_MS);
    await this.prisma.$transaction(async (tx) => {
      // Serialize per user; the partial unique index enforces
      // one pending request even under competing requests.
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'borrowbox:email-change:' + userId}, 0)) IS NULL AS "locked"`;
      await tx.emailChangeRequest.updateMany({
        where: { userId, status: 'PENDING' },
        data: { status: 'SUPERSEDED' },
      });
      await tx.emailChangeRequest.create({
        data: { userId, newEmail, tokenHash: this.tokens.hash(rawToken), expiresAt },
      });
      await this.audit.append(tx, {
        actorId: userId,
        action: 'EMAIL_CHANGE_REQUESTED',
        targetType: 'USER',
        targetId: userId,
        metadata: {},
      });
    });
    const origin = this.config.get('WEB_ORIGIN', { infer: true });
    try {
      await this.mail.sendEmail({
        to: newEmail,
        subject: 'Confirm your new BorrowBox email',
        text: [
          `Hi ${user.displayName},`,
          '',
          'Confirm this as your new BorrowBox email address by opening this link:',
          '',
          `${origin}/confirm-email-change?token=${encodeURIComponent(rawToken)}`,
          '',
          'The link expires in 24 hours and can only be used once.',
          'Your current email stays active until you confirm.',
          'If you did not ask for this, ignore this email.',
        ].join('\n'),
      });
      await this.mail.sendEmail({
        to: user.email,
        subject: 'Email change requested for your BorrowBox account',
        text: [
          `Hi ${user.displayName},`,
          '',
          'Someone asked to change the email address on your BorrowBox account.',
          'Your current address stays active until the new one is confirmed.',
          'If this was not you, change your password and contact support.',
        ].join('\n'),
      });
    } catch {
      // Delivery is best-effort; the pending request remains and
      // can be cancelled or superseded by a fresh request.
      this.logger.error('Failed to send email-change messages.');
    }
    return { pendingEmail: newEmail, expiresAt: expiresAt.toISOString() };
  }

  async status(userId: string): Promise<{ pendingEmail: string | null; expiresAt: string | null }> {
    const pending = await this.prisma.emailChangeRequest.findFirst({
      where: { userId, status: 'PENDING', expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });
    return {
      pendingEmail: pending?.newEmail ?? null,
      expiresAt: pending?.expiresAt.toISOString() ?? null,
    };
  }

  async cancel(userId: string): Promise<{ cancelled: boolean }> {
    const result = await this.prisma.emailChangeRequest.updateMany({
      where: { userId, status: 'PENDING' },
      data: { status: 'CANCELLED' },
    });
    return { cancelled: result.count > 0 };
  }

  /** Returns false for unknown/used/expired/cancelled tokens. */
  async confirm(rawToken: string): Promise<boolean> {
    const request = await this.prisma.emailChangeRequest.findUnique({
      where: { tokenHash: this.tokens.hash(rawToken) },
    });
    if (
      request === null ||
      request.status !== 'PENDING' ||
      request.expiresAt.getTime() <= Date.now()
    ) {
      return false;
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        const claimed = await tx.emailChangeRequest.updateMany({
          where: { id: request.id, status: 'PENDING', expiresAt: { gt: new Date() } },
          data: { status: 'COMPLETED', usedAt: new Date() },
        });
        if (claimed.count !== 1) return false;
        const user = await tx.user.findUnique({ where: { id: request.userId } });
        if (user === null) return false;
        const oldEmail = user.email;
        // Cite-xt unique constraint is the final guard against a
        // concurrent claim of the same address.
        await tx.user.update({
          where: { id: request.userId },
          data: { email: request.newEmail, emailVerifiedAt: new Date() },
        });
        await tx.session.updateMany({
          where: { userId: request.userId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        await this.audit.append(tx, {
          actorId: request.userId,
          action: 'EMAIL_CHANGED',
          targetType: 'USER',
          targetId: request.userId,
          metadata: {},
        });
        // Notice to the old mailbox after commit (best-effort).
        setImmediate(() => {
          void this.mail
            .sendEmail({
              to: oldEmail,
              subject: 'Your BorrowBox email was changed',
              text: 'The email address on your BorrowBox account was changed. All sessions were signed out. If this was not you, contact support immediately.',
            })
            .catch(() => undefined);
        });
        return true;
      });
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        (error as { code?: unknown }).code === 'P2002'
      ) {
        throw new ConflictException({
          code: 'EMAIL_TAKEN',
          message: 'An account with this email already exists.',
        });
      }
      throw error;
    }
  }
}
