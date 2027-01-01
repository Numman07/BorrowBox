import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.validation';
import { PrismaService } from '../database/prisma.service';
import { AuditService } from '../common/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { StorageService } from '../storage/storage.service';
import type { Prisma } from '../generated/prisma/client';
import {
  declaredMatchesDetected,
  detectImageType,
  type UploadedImageFile,
} from '../storage/image-validation';
import {
  InvalidImageError,
  processListingImage,
  type ProcessedImage,
} from '../storage/image-processing';

/**
 * Manual identity (NID) verification.
 *
 * Sir's rules: anyone may list items, but BORROWING requires an
 * admin-approved identity record. Approval is manual — an admin
 * looks at the NID photos and decides; nothing is instant.
 *
 * The photos are the most sensitive files in the system:
 * - stored in private storage under random `identity/<uuid>`
 *   keys (private Supabase bucket in production, never public);
 * - served only to an MFA-verified ADMIN through the review
 *   route, and every view is written to the audit log;
 * - kept while the account exists (dispute identification),
 *   deleted on account deletion, and replaced — old files
 *   deleted — when the member resubmits;
 * - no NID number is stored, parsed or shown anywhere. Only
 *   the verified/not-verified fact is ever public.
 */

export type IdentityStatus = 'NOT_SUBMITTED' | 'PENDING' | 'APPROVED' | 'REJECTED';

export interface MyIdentityStatus {
  status: IdentityStatus;
  submittedAt: string | null;
  reviewedAt: string | null;
  rejectionReason: string | null;
}

export interface AdminIdentityItem {
  id: string;
  userId: string;
  displayName: string;
  email: string;
  status: string;
  hasBackPhoto: boolean;
  submittedAt: string;
  reviewedAt: string | null;
  rejectionReason: string | null;
}

@Injectable()
export class IdentityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  /** The member's own verification state (no image keys, ever). */
  async getMyStatus(userId: string): Promise<MyIdentityStatus> {
    const record = await this.prisma.identityVerification.findUnique({ where: { userId } });
    if (record === null) {
      return {
        status: 'NOT_SUBMITTED',
        submittedAt: null,
        reviewedAt: null,
        rejectionReason: null,
      };
    }
    return {
      status: record.status,
      submittedAt: record.submittedAt.toISOString(),
      reviewedAt: record.reviewedAt?.toISOString() ?? null,
      rejectionReason: record.status === 'REJECTED' ? record.rejectionReason : null,
    };
  }

  /** True only when an admin has approved this member's ID. */
  async isIdVerified(userId: string): Promise<boolean> {
    const record = await this.prisma.identityVerification.findUnique({
      where: { userId },
      select: { status: true },
    });
    return record?.status === 'APPROVED';
  }

  /**
   * Submit (or resubmit after rejection) NID photos. Front is
   * required, back optional. Requires a verified email first —
   * identity review is for real, reachable accounts. An
   * already-approved member cannot resubmit (nothing to gain,
   * and it would erase the approved record); a pending member
   * may replace a blurry photo, which restarts the wait.
   */
  async submit(
    userId: string,
    front: UploadedImageFile,
    back: UploadedImageFile | undefined,
  ): Promise<MyIdentityStatus> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { status: true, emailVerifiedAt: true, deletedAt: true },
    });
    if (user === null || user.deletedAt !== null || user.status !== 'ACTIVE') {
      throw new ConflictException({
        code: 'ACCOUNT_NOT_ACTIVE',
        message: 'Your account is not active, so you cannot submit ID verification.',
      });
    }
    if (user.emailVerifiedAt === null) {
      throw new ForbiddenException({
        code: 'EMAIL_NOT_VERIFIED',
        message: 'Verify your email address before submitting ID verification.',
      });
    }
    const existing = await this.prisma.identityVerification.findUnique({ where: { userId } });
    if (existing?.status === 'APPROVED') {
      throw new ConflictException({
        code: 'ID_ALREADY_VERIFIED',
        message: 'Your ID is already verified.',
      });
    }
    const frontImage = await this.process(front, 'front');
    const backImage = back === undefined ? null : await this.process(back, 'back');
    const frontKey = await this.storage.saveIdentityImage(frontImage);
    let backKey: string | null = null;
    try {
      if (backImage !== null) backKey = await this.storage.saveIdentityImage(backImage);
      const now = new Date();
      await this.prisma.$transaction(async (tx) => {
        await tx.identityVerification.upsert({
          where: { userId },
          update: {
            status: 'PENDING',
            frontImageKey: frontKey,
            backImageKey: backKey,
            submittedAt: now,
            reviewedAt: null,
            reviewedById: null,
            rejectionReason: null,
          },
          create: { userId, frontImageKey: frontKey, backImageKey: backKey, submittedAt: now },
        });
        await this.audit.append(tx, {
          actorId: userId,
          action: 'IDENTITY_SUBMITTED',
          targetType: 'USER',
          targetId: userId,
          metadata: { resubmission: existing !== null },
        });
      });
    } catch (error) {
      // No orphan identity photos without a row pointing at them.
      await this.storage.deleteIdentityImage(frontKey).catch(() => undefined);
      if (backKey !== null) await this.storage.deleteIdentityImage(backKey).catch(() => undefined);
      throw error;
    }
    // Replaced photos are deleted, not kept.
    if (existing !== null) {
      await this.storage.deleteIdentityImage(existing.frontImageKey).catch(() => undefined);
      if (existing.backImageKey !== null) {
        await this.storage.deleteIdentityImage(existing.backImageKey).catch(() => undefined);
      }
    }
    return this.getMyStatus(userId);
  }

  /** Same upload validation as listing/avatar photos: magic
   * bytes, declared-type agreement, size, decode + re-encode
   * (strips EXIF/GPS from the NID photo too). */
  private async process(file: UploadedImageFile, side: string): Promise<ProcessedImage> {
    const detected = detectImageType(file.buffer);
    if (detected === null) {
      throw new BadRequestException({
        code: 'INVALID_IMAGE',
        message: `The ${side} photo must be a JPEG, PNG or WebP image.`,
      });
    }
    const maxBytes = this.config.get('MAX_UPLOAD_BYTES', { infer: true });
    if (file.size > maxBytes) {
      throw new BadRequestException({
        code: 'FILE_TOO_LARGE',
        message: `The ${side} photo must be at most ${Math.round(maxBytes / 1024 / 1024)} MB.`,
      });
    }
    if (!declaredMatchesDetected(file, detected)) {
      throw new BadRequestException({
        code: 'INVALID_IMAGE',
        message: 'The file type does not match its contents.',
      });
    }
    try {
      return await processListingImage(file.buffer, detected);
    } catch (error) {
      if (error instanceof InvalidImageError) {
        throw new BadRequestException({ code: 'INVALID_IMAGE', message: error.message });
      }
      throw error;
    }
  }

  // -- Admin review (MFA-gated at the controller) ----------------

  /** All submissions, newest first — pending, approved and
   * rejected are all retained for records. Filter by status
   * and/or search by name/email. Image keys never leave. */
  async listForAdmin(query: {
    status?: string;
    search?: string;
    page?: number;
    limit?: number;
  }): Promise<{ items: AdminIdentityItem[]; page: number; limit: number; total: number }> {
    const page = Math.min(1000, Math.max(1, query.page ?? 1));
    const limit = Math.min(50, Math.max(1, query.limit ?? 20));
    const status =
      query.status === 'PENDING' || query.status === 'APPROVED' || query.status === 'REJECTED'
        ? query.status
        : undefined;
    const search = query.search?.trim();
    const where: Prisma.IdentityVerificationWhereInput = {
      ...(status !== undefined ? { status } : {}),
      ...(search
        ? {
            user: {
              OR: [
                { displayName: { contains: search, mode: 'insensitive' as const } },
                { email: { contains: search, mode: 'insensitive' as const } },
              ],
            },
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.identityVerification.findMany({
        where,
        include: { user: { select: { displayName: true, email: true } } },
        orderBy: { submittedAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.identityVerification.count({ where }),
    ]);
    return {
      items: rows.map((row) => ({
        id: row.id,
        userId: row.userId,
        displayName: row.user.displayName,
        email: row.user.email,
        status: row.status,
        hasBackPhoto: row.backImageKey !== null,
        submittedAt: row.submittedAt.toISOString(),
        reviewedAt: row.reviewedAt?.toISOString() ?? null,
        rejectionReason: row.rejectionReason,
      })),
      page,
      limit,
      total,
    };
  }

  /**
   * Resolve one NID photo for the admin serving route. Every
   * view is audit-logged with the viewing admin — identity
   * photos are never looked at silently.
   */
  async getImageForAdmin(
    adminId: string,
    verificationId: string,
    side: 'front' | 'back',
  ): Promise<{ path: string; mime: string } | null> {
    const record = await this.prisma.identityVerification.findUnique({
      where: { id: verificationId },
    });
    if (record === null) return null;
    const key = side === 'front' ? record.frontImageKey : record.backImageKey;
    if (key === null) return null;
    const resolved = this.storage.resolveIdentity(key);
    if (resolved === null) return null;
    await this.prisma.$transaction(async (tx) => {
      await this.audit.append(tx, {
        actorId: adminId,
        action: 'IDENTITY_IMAGE_VIEWED',
        targetType: 'USER',
        targetId: record.userId,
        metadata: { verificationId: record.id, side },
      });
    });
    return resolved;
  }

  async readImageFile(path: string): Promise<Buffer> {
    return this.storage.readImageFile(path);
  }

  /** Approve or reject. Only a PENDING record can be decided;
   * the member is notified in-app (and by email if they opted
   * into notification email). */
  async review(
    adminId: string,
    verificationId: string,
    decision: 'APPROVED' | 'REJECTED',
    reason: string | undefined,
  ): Promise<{ id: string; status: string }> {
    if (decision === 'REJECTED' && (reason === undefined || reason.trim().length < 3)) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Give a short reason so the member knows what to fix.',
        details: [{ field: 'reason', message: 'A rejection reason is required.' }],
      });
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const record = await tx.identityVerification.findUnique({ where: { id: verificationId } });
      if (record === null) {
        throw new NotFoundException({ code: 'NOT_FOUND', message: 'Submission not found.' });
      }
      if (record.status !== 'PENDING') {
        throw new ConflictException({
          code: 'ALREADY_REVIEWED',
          message: 'This submission has already been reviewed.',
        });
      }
      const row = await tx.identityVerification.update({
        where: { id: verificationId },
        data: {
          status: decision,
          reviewedAt: new Date(),
          reviewedById: adminId,
          rejectionReason: decision === 'REJECTED' ? (reason?.trim() ?? null) : null,
        },
      });
      await this.audit.append(tx, {
        actorId: adminId,
        action: decision === 'APPROVED' ? 'IDENTITY_APPROVED' : 'IDENTITY_REJECTED',
        targetType: 'USER',
        targetId: record.userId,
        metadata: { verificationId: record.id },
      });
      await this.notifications.createInTransaction(tx, {
        userId: record.userId,
        type: 'IDENTITY_VERIFICATION_UPDATED',
        title: decision === 'APPROVED' ? 'Your ID is verified' : 'ID verification needs attention',
        body:
          decision === 'APPROVED'
            ? 'Your identity has been verified. You can now borrow items on BorrowBox.'
            : `We could not verify your ID: ${reason?.trim() ?? ''} You can submit a clearer photo from your profile.`,
        targetType: 'USER',
        targetId: record.userId,
      });
      return row;
    });
    return { id: updated.id, status: updated.status };
  }
}
