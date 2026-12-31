import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { ReportReason, TargetType, UserRole } from '../generated/prisma/client';
import { PrismaService } from '../database/prisma.service';
import type { Env } from '../config/env.validation';
import { StorageService } from '../storage/storage.service';
import {
  declaredMatchesDetected,
  detectImageType,
  type UploadedImageFile,
} from '../storage/image-validation';
import { InvalidImageError, processListingImage } from '../storage/image-processing';
import type { ProcessedImage } from '../storage/image-processing';

export interface ReportResponse {
  id: string;
  reporterId: string;
  targetType: string;
  targetId: string;
  reason: string;
  description: string;
  status: string;
  assignedToId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EvidenceResponse {
  id: string;
  targetType: string;
  targetId: string;
  mime: string;
  sizeBytes: number;
  createdAt: string;
}

const NOT_FOUND = { code: 'NOT_FOUND', message: 'Report not found.' };
const MAX_EVIDENCE_PER_REPORT = 8;

function toReportResponse(row: {
  id: string;
  reporterId: string;
  targetType: string;
  targetId: string;
  reason: string;
  description: string;
  status: string;
  assignedToId: string | null;
  createdAt: Date;
  updatedAt: Date;
}): ReportResponse {
  return {
    id: row.id,
    reporterId: row.reporterId,
    targetType: row.targetType,
    targetId: row.targetId,
    reason: row.reason,
    description: row.description,
    status: row.status,
    assignedToId: row.assignedToId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Reports (blueprint §5.8, §11.4).
 *
 * Any active user can report a user, listing, message, booking
 * or review they can see. The target is validated per type and a
 * target the reporter cannot see is 404, never a leak. One open
 * report per reporter per target; a second open report on the
 * same target is 409. Evidence photos are private (reporter +
 * moderators/admins only) and reuse the Phase 6 evidence
 * machinery: magic-byte validation, sharp re-encode, EXIF
 * stripped, at most 8 per report.
 */
@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async createReport(
    userId: string,
    role: UserRole,
    dto: {
      targetType: TargetType;
      targetId: string;
      reason: ReportReason;
      description: string;
    },
  ): Promise<ReportResponse> {
    await this.requireActiveUser(userId);
    await this.validateTarget(userId, role, dto.targetType, dto.targetId);
    const created = await this.prisma
      .$transaction(async (tx) => {
        const open = await tx.report.findFirst({
          where: {
            reporterId: userId,
            targetType: dto.targetType,
            targetId: dto.targetId,
            status: { in: ['OPEN', 'IN_REVIEW'] },
          },
        });
        if (open !== null) {
          throw new ConflictException({
            code: 'REPORT_ALREADY_OPEN',
            message: 'You already have an open report for this.',
          });
        }
        return tx.report.create({
          data: {
            reporterId: userId,
            targetType: dto.targetType,
            targetId: dto.targetId,
            reason: dto.reason,
            description: dto.description,
          },
        });
      })
      .catch((error: unknown) => {
        // Concurrent duplicate: the partial unique index
        // (reports_one_open_per_reporter_target) is the real
        // guard; report it the same way as the check above.
        if (
          typeof error === 'object' &&
          error !== null &&
          'code' in error &&
          (error as { code?: unknown }).code === 'P2002'
        ) {
          throw new ConflictException({
            code: 'REPORT_ALREADY_OPEN',
            message: 'You already have an open report for this.',
          });
        }
        throw error;
      });
    return toReportResponse(created);
  }

  async uploadEvidence(
    userId: string,
    reportId: string,
    file: UploadedImageFile | undefined,
  ): Promise<EvidenceResponse> {
    const report = await this.loadReportForReporter(userId, reportId);
    if (report.status !== 'OPEN' && report.status !== 'IN_REVIEW') {
      throw new ConflictException({
        code: 'REPORT_STATUS_INVALID',
        message: 'Evidence can only be added while a report is open.',
      });
    }
    if (file === undefined) {
      throw new BadRequestException({
        code: 'BAD_REQUEST',
        message: 'No image file was uploaded.',
      });
    }
    const maxBytes = this.config.get('MAX_UPLOAD_BYTES', { infer: true });
    if (file.size > maxBytes) {
      throw new BadRequestException({
        code: 'FILE_TOO_LARGE',
        message: `Image must be at most ${Math.round(maxBytes / 1024 / 1024)} MB.`,
      });
    }
    const detected = detectImageType(file.buffer);
    if (detected === null) {
      throw new BadRequestException({
        code: 'INVALID_IMAGE',
        message: 'Image must be a JPEG, PNG or WebP image.',
      });
    }
    // Correction (review C, blueprint §12.4): the declared MIME
    // type and filename extension must agree with the detected
    // signature — an inconsistent upload is rejected instead of
    // silently trusted.
    if (!declaredMatchesDetected(file, detected)) {
      throw new BadRequestException({
        code: 'INVALID_IMAGE',
        message: 'The file type does not match its contents.',
      });
    }
    let processed: ProcessedImage;
    try {
      processed = await processListingImage(file.buffer, detected);
    } catch (error) {
      if (error instanceof InvalidImageError) {
        throw new BadRequestException({ code: 'INVALID_IMAGE', message: error.message });
      }
      throw error;
    }
    const existingCount = await this.prisma.attachment.count({
      where: { targetType: 'REPORT', targetId: reportId },
    });
    if (existingCount >= MAX_EVIDENCE_PER_REPORT) {
      throw new ConflictException({
        code: 'EVIDENCE_LIMIT_REACHED',
        message: `A report can have at most ${MAX_EVIDENCE_PER_REPORT} evidence photos.`,
      });
    }
    // Write the file first; if the row insert then fails, the
    // orphan file is removed again (same pattern as booking
    // evidence in Phase 6).
    const key = await this.storage.saveEvidenceImage(processed);
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        await Promise.resolve(
          tx.$queryRaw`SELECT "id" FROM "reports" WHERE "id" = ${reportId}::uuid FOR UPDATE`,
        );
        const countInside = await tx.attachment.count({
          where: { targetType: 'REPORT', targetId: reportId },
        });
        if (countInside >= MAX_EVIDENCE_PER_REPORT) {
          throw new ConflictException({
            code: 'EVIDENCE_LIMIT_REACHED',
            message: `A report can have at most ${MAX_EVIDENCE_PER_REPORT} evidence photos.`,
          });
        }
        return tx.attachment.create({
          data: {
            uploaderId: userId,
            targetType: 'REPORT',
            targetId: reportId,
            storageKey: key,
            mimeType: processed.mime,
            sizeBytes: processed.buffer.length,
          },
        });
      });
      return {
        id: created.id,
        targetType: created.targetType,
        targetId: created.targetId,
        mime: created.mimeType,
        sizeBytes: created.sizeBytes,
        createdAt: created.createdAt.toISOString(),
      };
    } catch (error) {
      await this.storage.deleteEvidenceImage(key);
      throw error;
    }
  }

  async getEvidenceFile(
    userId: string,
    role: UserRole,
    reportId: string,
    attachmentId: string,
  ): Promise<{ path: string; mime: string } | null> {
    const report = await this.prisma.report.findUnique({ where: { id: reportId } });
    if (report === null) return null;
    const isStaff = role === 'MODERATOR' || role === 'ADMIN';
    if (report.reporterId !== userId && !isStaff) return null;
    const attachment = await this.prisma.attachment.findUnique({
      where: { id: attachmentId },
    });
    if (
      attachment === null ||
      attachment.targetType !== 'REPORT' ||
      attachment.targetId !== reportId ||
      attachment.removedAt !== null
    ) {
      return null;
    }
    return this.storage.resolveEvidence(attachment.storageKey);
  }

  async readEvidenceFile(path: string): Promise<Buffer> {
    return this.storage.readImageFile(path);
  }

  private async loadReportForReporter(userId: string, reportId: string) {
    const report = await this.prisma.report.findUnique({ where: { id: reportId } });
    if (report === null || report.reporterId !== userId) {
      throw new NotFoundException(NOT_FOUND);
    }
    return report;
  }

  /**
   * The target must exist and be visible to the reporter.
   * Anything the reporter cannot see is 404, never a leak.
   * Staff (moderator/admin) can see hidden listings, any
   * booking conversation and any review. Reporting yourself
   * is 400.
   */
  private async validateTarget(
    userId: string,
    role: UserRole,
    targetType: TargetType,
    targetId: string,
  ): Promise<void> {
    const isStaff = role === 'MODERATOR' || role === 'ADMIN';
    if (targetType === 'USER') {
      if (targetId === userId) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'You cannot report yourself.',
        });
      }
      const target = await this.prisma.user.findUnique({ where: { id: targetId } });
      if (target === null) throw new NotFoundException(NOT_FOUND);
      return;
    }
    if (targetType === 'LISTING') {
      const target = await this.prisma.listing.findUnique({ where: { id: targetId } });
      if (
        target === null ||
        (target.status !== 'PUBLISHED' && target.ownerId !== userId && !isStaff)
      ) {
        throw new NotFoundException(NOT_FOUND);
      }
      return;
    }
    if (targetType === 'BOOKING') {
      const target = await this.prisma.booking.findUnique({ where: { id: targetId } });
      if (
        target === null ||
        (target.ownerId !== userId && target.borrowerId !== userId && !isStaff)
      ) {
        throw new NotFoundException(NOT_FOUND);
      }
      return;
    }
    if (targetType === 'MESSAGE') {
      const target = await this.prisma.message.findUnique({
        where: { id: targetId },
        include: { conversation: { include: { booking: true } } },
      });
      if (
        target === null ||
        (target.conversation.booking.ownerId !== userId &&
          target.conversation.booking.borrowerId !== userId &&
          !isStaff)
      ) {
        throw new NotFoundException(NOT_FOUND);
      }
      return;
    }
    // REVIEW
    const target = await this.prisma.review.findUnique({ where: { id: targetId } });
    if (
      target === null ||
      (target.status !== 'APPROVED' &&
        target.reviewerId !== userId &&
        target.revieweeId !== userId &&
        !isStaff)
    ) {
      throw new NotFoundException(NOT_FOUND);
    }
  }

  private async requireActiveUser(userId: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { status: true },
    });
    if (user === null || user.status !== 'ACTIVE') {
      throw new ConflictException({
        code: 'ACCOUNT_NOT_ACTIVE',
        message: 'Your account is not active, so you cannot do that.',
      });
    }
  }
}
