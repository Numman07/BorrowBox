import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import type { Env } from '../config/env.validation';
import { MailService } from '../mail/mail.service';
import { PasswordService } from './password.service';
import { SecurityAlertsService } from './security-alerts.service';
import {
  SessionService,
  type CreatedSession,
  type SessionMeta,
  type SessionUser,
} from './session.service';
import { TokenService } from './tokens.service';
import type {
  ForgotPasswordDto,
  LoginDto,
  RegisterDto,
  ResetPasswordDto,
  VerifyEmailDto,
} from './dto/auth.dto';
import { toPrivateUser, type PrivateUserResponse } from '../users/user-serializers';

/** Verification tokens live 24 hours; reset tokens live 1 hour. */
export const VERIFICATION_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
export const PASSWORD_RESET_TOKEN_TTL_MS = 60 * 60 * 1000;

/**
 * Authentication (blueprint §5.1, §11.2, §12.1).
 *
 * Design notes (see docs/decisions/auth-sessions.md):
 * - Passwords: bcrypt, cost 12. Never stored or logged in plaintext.
 * - Sessions: server-side rows + HttpOnly SameSite cookies; the
 *   token itself is never stored, only its SHA-256 hash.
 * - Tokens (verification / reset): single-use, hashed, expiring.
 *   A used, expired or unknown token is rejected with the same
 *   generic error — no oracle.
 * - Login failures are generic: unknown email, wrong password and
 *   non-active account all return the same message, and a dummy
 *   bcrypt comparison runs when the account does not exist so the
 *   timing does not reveal whether the email is registered.
 * - Email delivery is best-effort: a mail failure never fails
 *   registration or password reset (blueprint §5.6).
 */
@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly sessions: SessionService,
    private readonly mail: MailService,
    private readonly securityAlerts: SecurityAlertsService,
  ) {}

  private async idVerified(userId: string): Promise<boolean> {
    const identity = await this.prisma.identityVerification.findUnique({
      where: { userId },
      select: { status: true },
    });
    return identity?.status === 'APPROVED';
  }

  private frontendUrl(path: string, token: string): string {
    const origin = this.config.get('WEB_ORIGIN', { infer: true });
    return `${origin}${path}?token=${encodeURIComponent(token)}`;
  }

  private async createVerificationToken(userId: string): Promise<string> {
    const rawToken = this.tokens.generate();
    await this.prisma.emailVerificationToken.updateMany({
      where: { userId, usedAt: null },
      data: { usedAt: new Date() },
    });
    await this.prisma.emailVerificationToken.create({
      data: {
        userId,
        tokenHash: this.tokens.hash(rawToken),
        expiresAt: new Date(Date.now() + VERIFICATION_TOKEN_TTL_MS),
      },
    });
    return rawToken;
  }

  private async sendVerificationEmail(user: {
    id: string;
    email: string;
    displayName: string;
  }): Promise<void> {
    try {
      const rawToken = await this.createVerificationToken(user.id);
      await this.mail.sendVerificationEmail({
        to: user.email,
        displayName: user.displayName,
        verifyUrl: this.frontendUrl('/verify-email', rawToken),
      });
    } catch (error) {
      // Email must never break registration (blueprint §5.6).
      this.logger.error(
        `Failed to send verification email to ${user.email}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  async register(
    dto: RegisterDto,
    meta: SessionMeta,
  ): Promise<{ user: PrivateUserResponse; session: CreatedSession }> {
    // Hash first so a duplicate-email rejection takes about as
    // long as a successful registration (no timing oracle), and
    // answer duplicates with a generic message that does not
    // confirm whether the email is already registered.
    const passwordHash = await this.passwords.hash(dto.password);
    const existing = await this.prisma.user.findUnique({ where: { email: dto.email } });
    if (existing !== null) {
      throw new ConflictException({
        code: 'REGISTRATION_FAILED',
        message:
          'Could not create account. If you already have an account, log in or reset your password.',
      });
    }
    const user = await this.prisma
      .$transaction(async (tx) => {
        const created = await tx.user.create({
          data: {
            email: dto.email,
            displayName: dto.displayName,
            passwordHash,
            role: 'USER',
            status: 'ACTIVE',
          },
        });
        await tx.userProfile.create({ data: { userId: created.id } });
        return created;
      })
      .catch((error: unknown) => {
        // Concurrent registration with the same email: the
        // citext unique constraint is the real guard; answer
        // with the same 409 as the pre-check above instead of
        // a 500.
        if (
          typeof error === 'object' &&
          error !== null &&
          'code' in error &&
          (error as { code?: unknown }).code === 'P2002'
        ) {
          throw new ConflictException({
            code: 'REGISTRATION_FAILED',
            message:
              'Could not create account. If you already have an account, log in or reset your password.',
          });
        }
        throw error;
      });
    const session = await this.sessions.create(user.id, meta);
    await this.securityAlerts.recordRegistration(user, meta);
    await this.sendVerificationEmail(user);
    const profile = await this.prisma.userProfile.findUnique({ where: { userId: user.id } });
    return { user: toPrivateUser(user, profile, await this.idVerified(user.id)), session };
  }

  /**
   * Returns null on any failure (unknown email, wrong password,
   * suspended or deletion-pending account) — the controller
   * answers with one generic 401 for all of them.
   */
  async login(
    dto: LoginDto,
    meta: SessionMeta,
  ): Promise<{ user: PrivateUserResponse; session: CreatedSession } | null> {
    const user = await this.prisma.user.findUnique({ where: { email: dto.email } });
    if (user === null) {
      await this.passwords.verifyDummy(dto.password);
      return null;
    }
    const matches = await this.passwords.verify(dto.password, user.passwordHash);
    if (!matches) {
      await this.securityAlerts.recordFailedLogin(user, meta);
      return null;
    }
    // Phase 8 (blueprint §6): LIMITED users can log in and
    // browse/read, but cannot write (every write path checks
    // ACTIVE separately). Only SUSPENDED and DELETION_PENDING
    // accounts cannot log in at all.
    if (user.status === 'SUSPENDED' || user.status === 'DELETION_PENDING') return null;
    const session = await this.sessions.create(user.id, meta);
    await this.securityAlerts.recordSuccessfulLogin(user, meta);
    const profile = await this.prisma.userProfile.findUnique({ where: { userId: user.id } });
    return { user: toPrivateUser(user, profile, await this.idVerified(user.id)), session };
  }

  async logout(sessionId: string): Promise<void> {
    await this.sessions.revoke(sessionId);
  }

  async refresh(
    sessionId: string,
    meta: SessionMeta,
  ): Promise<{ user: PrivateUserResponse; session: CreatedSession } | null> {
    const rotated = await this.sessions.rotate(sessionId, meta);
    if (rotated === null) return null;
    const user = await this.prisma.user.findUnique({
      where: { id: rotated.session.userId },
    });
    // Phase 8: as in login, only SUSPENDED and DELETION_PENDING
    // lose the session; LIMITED keeps refreshing.
    if (user === null || user.status === 'SUSPENDED' || user.status === 'DELETION_PENDING') {
      await this.sessions.revoke(rotated.session.id);
      return null;
    }
    const profile = await this.prisma.userProfile.findUnique({ where: { userId: user.id } });
    return { user: toPrivateUser(user, profile, await this.idVerified(user.id)), session: rotated };
  }

  /** Always succeeds silently: the caller answers with the same
   * generic message whether or not the email is registered
   * (blueprint §11.6 — no email-existence oracle). */
  async forgotPassword(dto: ForgotPasswordDto): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { email: dto.email } });
    // Phase 8: LIMITED users can still reset their password
    // (they can log in); SUSPENDED and DELETION_PENDING cannot.
    if (user === null || user.status === 'SUSPENDED' || user.status === 'DELETION_PENDING') return;
    try {
      const rawToken = this.tokens.generate();
      await this.prisma.passwordResetToken.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      await this.prisma.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash: this.tokens.hash(rawToken),
          expiresAt: new Date(Date.now() + PASSWORD_RESET_TOKEN_TTL_MS),
        },
      });
      await this.mail.sendPasswordResetEmail({
        to: user.email,
        displayName: user.displayName,
        resetUrl: this.frontendUrl('/reset-password', rawToken),
      });
    } catch {
      // Deliberately generic: the mail-provider error and the
      // recipient address never reach the logs (correction C).
      this.logger.error('Failed to send password reset email.');
    }
  }

  /** Returns false for an unknown, used or expired token (same
   * generic error for all three). On success the token is consumed
   * and every session of the user is revoked. The claim is atomic
   * (correction C): the token is consumed by a conditional update
   * inside the transaction, so two concurrent uses of the same
   * token cannot both succeed. */
  async resetPassword(dto: ResetPasswordDto): Promise<boolean> {
    const token = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash: this.tokens.hash(dto.token) },
    });
    if (token === null || token.usedAt !== null || token.expiresAt.getTime() <= Date.now()) {
      return false;
    }
    const passwordHash = await this.passwords.hash(dto.newPassword);
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.passwordResetToken.updateMany({
        where: { id: token.id, usedAt: null, expiresAt: { gt: new Date() } },
        data: { usedAt: new Date() },
      });
      if (claimed.count !== 1) return false;
      await tx.user.update({
        where: { id: token.userId },
        data: { passwordHash },
      });
      await tx.session.updateMany({
        where: { userId: token.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      return true;
    });
  }

  /** Returns false for an unknown, used or expired token (same
   * generic error for all three). The claim is atomic
   * (correction C): a conditional update inside the transaction
   * consumes the token, so two concurrent uses cannot both
   * succeed. */
  async verifyEmail(dto: VerifyEmailDto): Promise<boolean> {
    const token = await this.prisma.emailVerificationToken.findUnique({
      where: { tokenHash: this.tokens.hash(dto.token) },
    });
    if (token === null || token.usedAt !== null || token.expiresAt.getTime() <= Date.now()) {
      return false;
    }
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.emailVerificationToken.updateMany({
        where: { id: token.id, usedAt: null, expiresAt: { gt: new Date() } },
        data: { usedAt: new Date() },
      });
      if (claimed.count !== 1) return false;
      await tx.user.updateMany({
        where: { id: token.userId, emailVerifiedAt: null },
        data: { emailVerifiedAt: new Date() },
      });
      return true;
    });
  }

  /** Returns 'already-verified' when there is nothing to send. */
  async resendVerification(user: SessionUser): Promise<'sent' | 'already-verified'> {
    const current = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { id: true, email: true, displayName: true, emailVerifiedAt: true },
    });
    if (current === null) return 'already-verified';
    if (current.emailVerifiedAt !== null) return 'already-verified';
    await this.sendVerificationEmail(current);
    return 'sent';
  }
}
