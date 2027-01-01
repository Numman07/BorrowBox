import { randomBytes } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import type { Env } from '../config/env.validation';
import { AuditService } from '../common/audit.service';
import { StorageService } from '../storage/storage.service';
import { PasswordService } from '../auth/password.service';

const LIVE_BOOKING_STATUSES = [
  'APPROVED',
  'READY_FOR_PICKUP',
  'ACTIVE',
  'RETURN_REQUESTED',
] as const;

export interface DeletionPreview {
  requestId: string;
  userId: string;
  status: string;
  blockers: string[];
  counts: Record<string, number>;
  dryRun: true;
}

/**
 * Account deletion completion (Phase 11.4). Review -> optional
 * hold -> dry-run preview -> auditable completion with
 * anonymization. Historical bookings/reviews/audit keep an
 * anonymized party; personal profile data, credentials,
 * sessions, tokens, preferences and private files are erased.
 * Active loans and open disputes block completion (hold).
 * The last active admin can never be erased. Completion is
 * idempotent: a completed request returns its result again
 * without duplicate effects.
 */
@Injectable()
export class DeletionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DeletionService.name);
  private cleanupTimer: NodeJS.Timeout | null = null;
  private cleanupRunning = false;

  /** Independent retry: startup + every 5 minutes, so failed
   * file cleanup recovers without another account deletion. */
  onModuleInit(): void {
    const run = (): void => {
      if (this.cleanupRunning) return;
      this.cleanupRunning = true;
      void this.processFileCleanup()
        .catch((error: unknown) => this.logger.error(`File cleanup retry failed: ${String(error)}`))
        .finally(() => {
          this.cleanupRunning = false;
        });
    };
    run();
    this.cleanupTimer = setInterval(run, 5 * 60 * 1000);
    this.cleanupTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.cleanupTimer !== null) clearInterval(this.cleanupTimer);
  }

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    private readonly passwords: PasswordService,
  ) {}

  async list(status?: string): Promise<unknown[]> {
    const allowed = ['PENDING', 'ON_HOLD', 'COMPLETED', 'CANCELLED'];
    if (status !== undefined && !allowed.includes(status)) {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Invalid status.' });
    }
    const rows = await this.prisma.accountDeletionRequest.findMany({
      where: status !== undefined ? { status: status as never } : {},
      orderBy: { requestedAt: 'asc' },
      take: 100,
      include: {
        user: { select: { id: true, email: true, displayName: true, role: true, status: true } },
      },
    });
    return rows.map((row) => ({
      id: row.id,
      userId: row.userId,
      email: row.user.email,
      displayName: row.user.displayName,
      role: row.user.role,
      accountStatus: row.user.status,
      status: row.status,
      reason: row.reason,
      holdReason: row.holdReason,
      requestedAt: row.requestedAt.toISOString(),
      reviewedAt: row.reviewedAt?.toISOString() ?? null,
      resolvedAt: row.resolvedAt?.toISOString() ?? null,
    }));
  }

  private async load(id: string) {
    const request = await this.prisma.accountDeletionRequest.findUnique({
      where: { id },
      include: { user: true },
    });
    if (request === null) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Deletion request not found.' });
    }
    return request;
  }

  async hold(adminId: string, id: string, reason: string): Promise<{ status: string }> {
    const request = await this.load(id);
    if (request.status === 'COMPLETED' || request.status === 'CANCELLED') {
      throw new ConflictException({
        code: 'DELETION_CLOSED',
        message: 'This deletion request is already closed.',
      });
    }
    await this.prisma.$transaction(async (tx) => {
      const held = await tx.accountDeletionRequest.updateMany({
        where: { id, status: { in: ['PENDING', 'ON_HOLD'] } },
        data: { status: 'ON_HOLD', holdReason: reason, reviewedAt: new Date() },
      });
      if (held.count === 0) {
        throw new ConflictException({
          code: 'DELETION_CLOSED',
          message: 'This deletion request is already closed.',
        });
      }
      await this.audit.append(tx, {
        actorId: adminId,
        action: 'ACCOUNT_DELETION_HELD',
        targetType: 'USER',
        targetId: request.userId,
        metadata: { reason },
      });
    });
    return { status: 'ON_HOLD' };
  }

  async release(adminId: string, id: string): Promise<{ status: string }> {
    const request = await this.load(id);
    if (request.status !== 'ON_HOLD') {
      throw new ConflictException({
        code: 'DELETION_NOT_HELD',
        message: 'This deletion request is not on hold.',
      });
    }
    await this.prisma.$transaction(async (tx) => {
      const released = await tx.accountDeletionRequest.updateMany({
        where: { id, status: 'ON_HOLD' },
        data: { status: 'PENDING', holdReason: null, reviewedAt: new Date() },
      });
      if (released.count === 0) {
        throw new ConflictException({
          code: 'DELETION_NOT_HELD',
          message: 'This deletion request is not on hold.',
        });
      }
      await this.audit.append(tx, {
        actorId: adminId,
        action: 'ACCOUNT_DELETION_RELEASED',
        targetType: 'USER',
        targetId: request.userId,
        metadata: {},
      });
    });
    return { status: 'PENDING' };
  }

  /** Cancel the request and restore the account to ACTIVE. */
  async cancel(adminId: string, id: string, reason: string): Promise<{ status: string }> {
    const request = await this.load(id);
    if (request.status === 'COMPLETED' || request.status === 'CANCELLED') {
      throw new ConflictException({
        code: 'DELETION_CLOSED',
        message: 'This deletion request is already closed.',
      });
    }
    await this.prisma.$transaction(async (tx) => {
      const cancelled = await tx.accountDeletionRequest.updateMany({
        where: { id, status: { in: ['PENDING', 'ON_HOLD'] } },
        data: {
          status: 'CANCELLED',
          resolvedAt: new Date(),
          resolvedById: adminId,
          completionNote: reason,
          reviewedAt: new Date(),
        },
      });
      if (cancelled.count === 0) {
        throw new ConflictException({
          code: 'DELETION_CLOSED',
          message: 'This deletion request is already closed.',
        });
      }
      await tx.user.update({ where: { id: request.userId }, data: { status: 'ACTIVE' } });
      await this.audit.append(tx, {
        actorId: adminId,
        action: 'ACCOUNT_DELETION_CANCELLED',
        targetType: 'USER',
        targetId: request.userId,
        metadata: { reason },
      });
    });
    return { status: 'CANCELLED' };
  }

  async preview(id: string): Promise<DeletionPreview> {
    const request = await this.load(id);
    const userId = request.userId;
    const [liveBookings, openDisputes, listings, attachments, sessions, notifications, messages] =
      await Promise.all([
        this.prisma.booking.count({
          where: {
            OR: [{ ownerId: userId }, { borrowerId: userId }],
            status: { in: [...LIVE_BOOKING_STATUSES] },
          },
        }),
        this.prisma.dispute.count({
          where: {
            status: { in: ['OPEN', 'IN_REVIEW'] },
            booking: { OR: [{ ownerId: userId }, { borrowerId: userId }] },
          },
        }),
        this.prisma.listing.count({ where: { ownerId: userId, deletedAt: null } }),
        this.prisma.attachment.count({ where: { uploaderId: userId, removedAt: null } }),
        this.prisma.session.count({ where: { userId, revokedAt: null } }),
        this.prisma.notification.count({ where: { userId } }),
        this.prisma.message.count({ where: { senderId: userId } }),
      ]);
    const blockers: string[] = [];
    if (request.status === 'ON_HOLD') {
      blockers.push('This request is on hold and must be explicitly released first.');
    }
    if (liveBookings > 0) blockers.push(`${liveBookings} live booking(s) must finish first.`);
    if (openDisputes > 0) blockers.push(`${openDisputes} open dispute(s) must be resolved first.`);
    if (request.user.role === 'ADMIN') {
      const admins = await this.prisma.user.count({
        where: { role: 'ADMIN', status: 'ACTIVE', deletedAt: null },
      });
      if (admins <= 1) blockers.push('This is the last active administrator.');
    }
    return {
      requestId: id,
      userId,
      status: request.status,
      blockers,
      counts: {
        liveBookings,
        openDisputes,
        listings,
        attachments,
        sessions,
        notifications,
        messages,
      },
      dryRun: true,
    };
  }

  async complete(
    adminId: string,
    id: string,
    reason: string,
    execute: boolean,
  ): Promise<DeletionPreview | { status: string; alreadyCompleted: boolean }> {
    const request = await this.load(id);
    if (request.status === 'COMPLETED') {
      return { status: 'COMPLETED', alreadyCompleted: true };
    }
    if (request.status === 'CANCELLED') {
      throw new ConflictException({
        code: 'DELETION_CLOSED',
        message: 'This deletion request was cancelled.',
      });
    }
    const preview = await this.preview(id);
    if (!execute) return preview;
    if (preview.blockers.length > 0) {
      throw new ConflictException({
        code: 'DELETION_BLOCKED',
        message: `Deletion cannot complete yet: ${preview.blockers.join(' ')}`,
      });
    }
    const userId = request.userId;
    const profile = await this.prisma.userProfile.findUnique({ where: { userId } });
    const attachments = await this.prisma.attachment.findMany({
      where: { uploaderId: userId, removedAt: null },
      select: { id: true, storageKey: true },
    });
    const identity = await this.prisma.identityVerification.findUnique({ where: { userId } });
    const listingImages = await this.prisma.listingImage.findMany({
      where: { listing: { ownerId: userId } },
      select: { storageKey: true },
    });
    const passwordHash = await this.passwords.hash(randomBytes(32).toString('hex'));
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.accountDeletionRequest.updateMany({
        where: { id, status: 'PENDING' },
        data: {
          status: 'COMPLETED',
          resolvedAt: new Date(),
          resolvedById: adminId,
          completionNote: reason,
          reviewedAt: new Date(),
        },
      });
      if (claimed.count !== 1) {
        throw new ConflictException({
          code: 'DELETION_CLOSED',
          message: 'This deletion request changed state.',
        });
      }
      await tx.user.update({
        where: { id: userId },
        data: {
          email: `deleted-${userId}@deleted.borrowbox.local`,
          displayName: 'Deleted member',
          passwordHash,
          emailVerifiedAt: null,
          status: 'SUSPENDED',
          deletedAt: new Date(),
        },
      });
      await tx.userProfile.updateMany({
        where: { userId },
        data: { bio: null, avatarKey: null, approximateArea: null },
      });
      await tx.session.deleteMany({ where: { userId } });
      await tx.emailVerificationToken.deleteMany({ where: { userId } });
      await tx.passwordResetToken.deleteMany({ where: { userId } });
      await tx.emailChangeRequest.deleteMany({ where: { userId } });
      await tx.mfaCredential.deleteMany({ where: { userId } });
      await tx.notificationPreference.deleteMany({ where: { userId } });
      await tx.identityVerification.deleteMany({ where: { userId } });
      await tx.notification.deleteMany({ where: { userId } });
      await tx.savedItem.deleteMany({ where: { userId } });
      await tx.idempotencyRecord.deleteMany({ where: { actorId: userId } });
      await tx.analyticsEvent.updateMany({ where: { userId }, data: { userId: null } });
      await tx.userBlock.deleteMany({
        where: { OR: [{ blockerId: userId }, { blockedId: userId }] },
      });
      await tx.listing.updateMany({
        where: { ownerId: userId },
        data: { status: 'REMOVED', deletedAt: new Date() },
      });
      await tx.attachment.updateMany({
        where: { uploaderId: userId, removedAt: null },
        data: { removedAt: new Date(), removedById: adminId, removalReason: 'Account deletion' },
      });
      await tx.booking.updateMany({
        where: { borrowerId: userId, status: 'PENDING' },
        data: { status: 'CANCELLED', cancelledAt: new Date() },
      });
      await tx.booking.updateMany({
        where: { ownerId: userId, status: 'PENDING' },
        data: { status: 'REJECTED' },
      });
      const cleanup: Array<{ storageKey: string; kind: string; reason: string }> = [
        ...attachments.map((a) => ({
          storageKey: a.storageKey,
          kind: 'evidence',
          reason: 'Account deletion',
        })),
        ...listingImages.map((i) => ({
          storageKey: i.storageKey,
          kind: 'listing-image',
          reason: 'Account deletion',
        })),
      ];
      if (identity !== null) {
        cleanup.push({
          storageKey: identity.frontImageKey,
          kind: 'identity',
          reason: 'Account deletion',
        });
        if (identity.backImageKey !== null) {
          cleanup.push({
            storageKey: identity.backImageKey,
            kind: 'identity',
            reason: 'Account deletion',
          });
        }
      }
      if (profile?.avatarKey != null) {
        cleanup.push({ storageKey: profile.avatarKey, kind: 'avatar', reason: 'Account deletion' });
      }
      if (cleanup.length > 0) await tx.fileCleanupTask.createMany({ data: cleanup });
      await this.audit.append(tx, {
        actorId: adminId,
        action: 'ACCOUNT_DELETION_COMPLETED',
        targetType: 'USER',
        targetId: userId,
        metadata: { reason, counts: preview.counts },
      });
    });
    // Files after commit via durable cleanup tasks: failures
    // stay recorded and retryable, never swallowed.
    await this.processFileCleanup();
    return { status: 'COMPLETED', alreadyCompleted: false };
  }

  /** Delete files for pending cleanup tasks; record failures. */
  async processFileCleanup(limit = 50): Promise<{ completed: number; failed: number }> {
    const tasks = await this.prisma.fileCleanupTask.findMany({
      where: { completedAt: null, attempts: { lt: 20 } },
      orderBy: { createdAt: 'asc' },
      take: limit,
    });
    let completed = 0;
    let failed = 0;
    const uploadDir = this.config.get('UPLOAD_DIR', { infer: true });
    for (const task of tasks) {
      try {
        if (task.kind === 'evidence') await this.storage.deleteEvidenceImage(task.storageKey);
        else if (task.kind === 'listing-image')
          await this.storage.deleteListingImage(task.storageKey);
        else if (task.kind === 'avatar') await this.storage.deleteAvatarImage(task.storageKey);
        else if (task.kind === 'identity') await this.storage.deleteIdentityImage(task.storageKey);
        else {
          await rm(join(uploadDir, task.storageKey), { force: true });
        }
        await this.prisma.fileCleanupTask.update({
          where: { id: task.id },
          data: { completedAt: new Date(), attempts: { increment: 1 }, lastError: null },
        });
        completed += 1;
      } catch (error) {
        failed += 1;
        await this.prisma.fileCleanupTask.update({
          where: { id: task.id },
          data: {
            attempts: { increment: 1 },
            lastError: error instanceof Error ? error.message.slice(0, 500) : 'unknown error',
          },
        });
      }
    }
    return { completed, failed };
  }
}
