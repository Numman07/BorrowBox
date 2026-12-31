import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AccountStatus, Session, UserRole } from '../generated/prisma/client';
import { PrismaService } from '../database/prisma.service';
import type { Env } from '../config/env.validation';
import { TokenService } from './tokens.service';

/** The user data a validated session carries (safe to attach to a
 * request — never includes the password hash). */
export interface SessionUser {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  status: AccountStatus;
  emailVerifiedAt: Date | null;
}

export interface SessionMeta {
  userAgent?: string;
  ipAddress?: string;
}

export interface CreatedSession {
  rawToken: string;
  rawCsrfToken: string;
  session: Session;
}

const USER_SELECT = {
  id: true,
  email: true,
  displayName: true,
  role: true,
  status: true,
  emailVerifiedAt: true,
} as const;

/**
 * Server-side sessions (blueprint §12.1).
 *
 * The browser holds only a random token in an HttpOnly, SameSite
 * cookie. The database holds the SHA-256 hash, the expiry and a
 * revocation flag, so a session can be invalidated instantly (logout,
 * password change, suspension, deletion request) without waiting
 * for a token to expire. Sessions live SESSION_TTL_DAYS (default 7)
 * and are rotated by POST /auth/refresh.
 */
@Injectable()
export class SessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly tokens: TokenService,
  ) {}

  private expiryFromNow(): Date {
    const days = this.config.get('SESSION_TTL_DAYS', { infer: true });
    return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  }

  async create(userId: string, meta: SessionMeta): Promise<CreatedSession> {
    const rawToken = this.tokens.generate();
    const rawCsrfToken = this.tokens.generate();
    const session = await this.prisma.session.create({
      data: {
        userId,
        tokenHash: this.tokens.hash(rawToken),
        csrfTokenHash: this.tokens.hash(rawCsrfToken),
        userAgent: meta.userAgent?.slice(0, 512) ?? null,
        ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
        expiresAt: this.expiryFromNow(),
        // Login and registration both prove the password, so
        // the session starts recently authenticated (correction
        // C: admin role changes need a fresh proof).
        authenticatedAt: new Date(),
      },
    });
    return { rawToken, rawCsrfToken, session };
  }

  /** Validate a raw session token. Returns null for an unknown,
   * revoked or expired token, and for a user who is SUSPENDED
   * or DELETION_PENDING (those accounts lose their sessions
   * immediately). LIMITED users keep their sessions: they can
   * log in and read, but write paths check ACTIVE separately. */
  async validate(rawToken: string): Promise<{ session: Session; user: SessionUser } | null> {
    const session = await this.prisma.session.findUnique({
      where: { tokenHash: this.tokens.hash(rawToken) },
      include: { user: { select: USER_SELECT } },
    });
    if (session === null) return null;
    if (session.revokedAt !== null) return null;
    if (session.expiresAt.getTime() <= Date.now()) return null;
    // Phase 8 (blueprint §6): SUSPENDED and DELETION_PENDING
    // accounts lose their sessions immediately. LIMITED accounts
    // keep theirs — they can log in and read, but every write
    // path checks ACTIVE separately (requireActiveUser).
    if (session.user.status === 'SUSPENDED' || session.user.status === 'DELETION_PENDING')
      return null;
    return { session, user: session.user };
  }

  async revoke(sessionId: string): Promise<void> {
    await this.prisma.session.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /** Revoke every session of a user, optionally keeping one (the
   * session that triggered the change, which is then rotated). */
  async revokeAll(userId: string, exceptSessionId?: string): Promise<void> {
    await this.prisma.session.updateMany({
      where: {
        userId,
        revokedAt: null,
        ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}),
      },
      data: { revokedAt: new Date() },
    });
  }

  /** Rotate a session: revoke the old row and issue a fresh token
   * and CSRF token for the same user. Used by POST /auth/refresh
   * and after a password change. The revocation and the new
   * session are one atomic transaction (correction C): the old
   * row is revoked by a conditional update, so two concurrent
   * rotations of the same session cannot both succeed — the
   * second finds the row already revoked and gets nothing. */
  async rotate(sessionId: string, meta: SessionMeta): Promise<CreatedSession | null> {
    const rawToken = this.tokens.generate();
    const rawCsrfToken = this.tokens.generate();
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.session.updateMany({
        where: { id: sessionId, revokedAt: null, expiresAt: { gt: new Date() } },
        data: { revokedAt: new Date() },
      });
      if (claimed.count !== 1) return null;
      const old = await tx.session.findUniqueOrThrow({
        where: { id: sessionId },
        select: { userId: true, authenticatedAt: true },
      });
      const session = await tx.session.create({
        data: {
          userId: old.userId,
          tokenHash: this.tokens.hash(rawToken),
          csrfTokenHash: this.tokens.hash(rawCsrfToken),
          userAgent: meta.userAgent?.slice(0, 512) ?? null,
          ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
          expiresAt: this.expiryFromNow(),
          // Rotation is not a fresh login: the new session
          // inherits the old one's last password proof.
          authenticatedAt: old.authenticatedAt,
        },
      });
      return { rawToken, rawCsrfToken, session };
    });
  }

  /** Record last use (called on refresh, not on every request, so
   * a read-heavy session does not write on every request). */
  async touch(sessionId: string): Promise<void> {
    await this.prisma.session.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { lastUsedAt: new Date() },
    });
  }
}
