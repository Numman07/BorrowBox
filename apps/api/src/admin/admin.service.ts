import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  AccountStatus,
  BookingStatus,
  DisputeResolution,
  ListingStatus,
  Prisma,
  ReportStatus,
  ReviewStatus,
  TargetType,
  UserRole,
} from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { SessionService } from '../auth/session.service';
import { NotificationsService } from '../notifications/notifications.service';

export interface DashboardResponse {
  users: { total: number; byStatus: Record<string, number>; moderators: number; admins: number };
  listings: { total: number; byStatus: Record<string, number> };
  bookings: { total: number; byStatus: Record<string, number> };
  reports: { open: number; inReview: number; total: number };
  disputes: { open: number; inReview: number; total: number };
  reviews: { pending: number; total: number };
  recentReports: {
    id: string;
    targetType: string;
    reason: string;
    status: string;
    createdAt: string;
  }[];
  recentDisputes: {
    id: string;
    bookingId: string;
    reason: string;
    status: string;
    createdAt: string;
  }[];
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}

const NOT_FOUND_REPORT = { code: 'NOT_FOUND', message: 'Report not found.' };
const NOT_FOUND_USER = { code: 'NOT_FOUND', message: 'User not found.' };
const NOT_FOUND_LISTING = { code: 'NOT_FOUND', message: 'Listing not found.' };
const NOT_FOUND_DISPUTE = { code: 'NOT_FOUND', message: 'Dispute not found.' };
const NOT_FOUND_REVIEW = { code: 'NOT_FOUND', message: 'Review not found.' };
const NOT_FOUND_CATEGORY = { code: 'NOT_FOUND', message: 'Category not found.' };

const RESOLUTION_LABELS: Record<DisputeResolution, string> = {
  RESOLVED_RETURNED: 'resolved — the item was returned',
  RESOLVED_COMPENSATION_OFF_PLATFORM: 'resolved — compensation agreed off-platform',
  NO_VIOLATION: 'resolved — no violation found',
  ACCOUNT_ACTION: 'resolved — account action taken',
  UNRESOLVED: 'closed as unresolved',
};

/**
 * The booking status a dispute resolution moves the booking to.
 * RESOLVED_RETURNED and RESOLVED_COMPENSATION_OFF_PLATFORM both
 * complete the booking (the app never processes or promises
 * compensation). ACCOUNT_ACTION and UNRESOLVED cancel it.
 * NO_VIOLATION restores the status the booking had before the
 * dispute, read from the DISPUTED event's fromStatus.
 */
function resolutionTargetStatus(
  resolution: DisputeResolution,
  preDisputeStatus: BookingStatus | null,
): BookingStatus {
  if (resolution === 'NO_VIOLATION') {
    if (preDisputeStatus === null) {
      // Every dispute opened through the API writes a DISPUTED
      // event with fromStatus; the seed does too. If it is ever
      // missing, the booking stays DISPUTED and the resolution
      // is refused rather than guessing a state.
      throw new ConflictException({
        code: 'DISPUTE_STATE_UNKNOWN',
        message: 'The booking state before the dispute is unknown, so it cannot be restored.',
      });
    }
    return preDisputeStatus;
  }
  if (resolution === 'RESOLVED_RETURNED' || resolution === 'RESOLVED_COMPENSATION_OFF_PLATFORM') {
    return 'COMPLETED';
  }
  return 'CANCELLED';
}

/**
 * Admin and moderation (blueprint §5.8, §11.5).
 *
 * Scoped permissions (enforced by @Roles on the controller):
 * MODERATOR — reports, disputes, review and listing moderation,
 * dashboard. ADMIN — all of that, plus user status/role changes,
 * categories and audit search. Every mutation writes an AuditLog
 * row in the same transaction as the change; high-impact actions
 * require a reason. Audit rows are never updated or deleted by
 * the app.
 */
@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly notifications: NotificationsService,
  ) {}

  // -- Dashboard ---------------------------------------------------

  async getDashboard(): Promise<DashboardResponse> {
    const [
      users,
      moderatorCount,
      adminCount,
      listings,
      bookings,
      reports,
      disputes,
      reviews,
      recentReports,
      recentDisputes,
    ] = await Promise.all([
      this.prisma.user.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.user.count({ where: { role: 'MODERATOR' } }),
      this.prisma.user.count({ where: { role: 'ADMIN' } }),
      this.prisma.listing.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.booking.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.report.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.dispute.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.review.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.report.findMany({
        orderBy: { createdAt: 'desc' },
        take: 5,
        select: { id: true, targetType: true, reason: true, status: true, createdAt: true },
      }),
      this.prisma.dispute.findMany({
        orderBy: { createdAt: 'desc' },
        take: 5,
        select: { id: true, bookingId: true, reason: true, status: true, createdAt: true },
      }),
    ]);
    const byStatus = (rows: { status: string; _count: { _all: number } }[]) => {
      const out: Record<string, number> = {};
      for (const row of rows) out[row.status] = row._count._all;
      return out;
    };
    const total = (rows: { _count: { _all: number } }[]) =>
      rows.reduce((sum, row) => sum + row._count._all, 0);
    return {
      users: {
        total: total(users),
        byStatus: byStatus(users),
        moderators: moderatorCount,
        admins: adminCount,
      },
      listings: { total: total(listings), byStatus: byStatus(listings) },
      bookings: { total: total(bookings), byStatus: byStatus(bookings) },
      reports: {
        open: byStatus(reports).OPEN ?? 0,
        inReview: byStatus(reports).IN_REVIEW ?? 0,
        total: total(reports),
      },
      disputes: {
        open: byStatus(disputes).OPEN ?? 0,
        inReview: byStatus(disputes).IN_REVIEW ?? 0,
        total: total(disputes),
      },
      reviews: { pending: byStatus(reviews).PENDING ?? 0, total: total(reviews) },
      recentReports: recentReports.map((row) => ({
        id: row.id,
        targetType: row.targetType,
        reason: row.reason,
        status: row.status,
        createdAt: row.createdAt.toISOString(),
      })),
      recentDisputes: recentDisputes.map((row) => ({
        id: row.id,
        bookingId: row.bookingId,
        reason: row.reason,
        status: row.status,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }

  // -- Reports -----------------------------------------------------

  async listReports(query: {
    page?: number;
    limit?: number;
    status?: ReportStatus;
    targetType?: TargetType;
    assignedToId?: string;
  }): Promise<Paginated<Record<string, unknown>>> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where: Prisma.ReportWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.targetType ? { targetType: query.targetType } : {}),
      ...(query.assignedToId ? { assignedToId: query.assignedToId } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.report.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: { reporter: { select: { displayName: true } } },
      }),
      this.prisma.report.count({ where }),
    ]);
    return {
      items: rows.map((row) => ({
        id: row.id,
        reporterId: row.reporterId,
        reporterDisplayName: row.reporter.displayName,
        targetType: row.targetType,
        targetId: row.targetId,
        reason: row.reason,
        description: row.description,
        status: row.status,
        assignedToId: row.assignedToId,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      })),
      total,
      page,
      limit,
    };
  }

  async updateReport(
    adminId: string,
    id: string,
    dto: { status: ReportStatus; assignedToId?: string | null; note?: string },
  ): Promise<Record<string, unknown>> {
    if (
      (dto.status === 'ACTION_TAKEN' || dto.status === 'DISMISSED') &&
      (dto.note === undefined || dto.note.trim() === '')
    ) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'A note is required when closing a report.',
        details: [{ field: 'note', message: 'A note is required when closing a report.' }],
      });
    }
    if (dto.assignedToId !== undefined && dto.assignedToId !== null) {
      const assignee = await this.prisma.user.findUnique({ where: { id: dto.assignedToId } });
      if (assignee === null || (assignee.role !== 'MODERATOR' && assignee.role !== 'ADMIN')) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'A report can only be assigned to a moderator or admin.',
          details: [
            {
              field: 'assignedToId',
              message: 'A report can only be assigned to a moderator or admin.',
            },
          ],
        });
      }
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const report = await tx.report.findUnique({ where: { id } });
      if (report === null) throw new NotFoundException(NOT_FOUND_REPORT);
      const next = await tx.report.update({
        where: { id },
        data: {
          status: dto.status,
          ...(dto.assignedToId !== undefined ? { assignedToId: dto.assignedToId } : {}),
        },
      });
      await this.writeAudit(tx, adminId, 'REPORT_STATUS', 'REPORT', id, {
        fromStatus: report.status,
        toStatus: dto.status,
        ...(dto.note ? { note: dto.note } : {}),
      });
      return next;
    });
    return { id: updated.id, status: updated.status, assignedToId: updated.assignedToId };
  }

  // -- Users -------------------------------------------------------

  async listUsers(query: {
    page?: number;
    limit?: number;
    status?: AccountStatus;
    role?: UserRole;
    search?: string;
  }): Promise<Paginated<Record<string, unknown>>> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where: Prisma.UserWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.role ? { role: query.role } : {}),
      ...(query.search
        ? {
            OR: [
              { email: { contains: query.search, mode: 'insensitive' } },
              { displayName: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true,
          email: true,
          displayName: true,
          role: true,
          status: true,
          createdAt: true,
        },
      }),
      this.prisma.user.count({ where }),
    ]);
    return {
      items: rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })),
      total,
      page,
      limit,
    };
  }

  async updateUserStatus(
    adminId: string,
    id: string,
    dto: { status: AccountStatus; reason: string },
  ): Promise<Record<string, unknown>> {
    if (dto.status === 'DELETION_PENDING') {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Deletion requests go through the account-deletion flow, not this endpoint.',
        details: [
          { field: 'status', message: 'Deletion requests go through the account-deletion flow.' },
        ],
      });
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const target = await tx.user.findUnique({ where: { id } });
      if (target === null) throw new NotFoundException(NOT_FOUND_USER);
      this.forbidProtectedUser(adminId, target);
      const next = await tx.user.update({ where: { id }, data: { status: dto.status } });
      await this.writeAudit(tx, adminId, 'USER_STATUS', 'USER', id, {
        fromStatus: target.status,
        toStatus: dto.status,
        reason: dto.reason,
      });
      return next;
    });
    if (dto.status === 'SUSPENDED') {
      // A suspended user cannot log in; kill their live sessions
      // now instead of waiting for them to expire.
      await this.sessions.revokeAll(id);
    }
    return { id: updated.id, status: updated.status };
  }

  async updateUserRole(
    adminId: string,
    id: string,
    dto: { role: UserRole; reason: string },
  ): Promise<Record<string, unknown>> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const target = await tx.user.findUnique({ where: { id } });
      if (target === null) throw new NotFoundException(NOT_FOUND_USER);
      this.forbidProtectedUser(adminId, target);
      const next = await tx.user.update({ where: { id }, data: { role: dto.role } });
      await this.writeAudit(tx, adminId, 'USER_ROLE', 'USER', id, {
        fromRole: target.role,
        toRole: dto.role,
        reason: dto.reason,
      });
      return next;
    });
    return { id: updated.id, role: updated.role };
  }

  async warnUser(
    adminId: string,
    id: string,
    dto: { reason: string },
  ): Promise<Record<string, unknown>> {
    const warned = await this.prisma.$transaction(async (tx) => {
      const target = await tx.user.findUnique({ where: { id } });
      if (target === null) throw new NotFoundException(NOT_FOUND_USER);
      if (target.id === adminId) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'You cannot warn yourself.',
        });
      }
      await this.notifications.createInTransaction(tx, {
        userId: id,
        type: 'ACCOUNT_WARNING',
        title: 'Warning from BorrowBox',
        body: dto.reason,
        targetType: 'USER',
        targetId: id,
      });
      await this.writeAudit(tx, adminId, 'USER_WARN', 'USER', id, { reason: dto.reason });
      return target;
    });
    return { id: warned.id, warned: true };
  }

  // -- Listings ----------------------------------------------------

  async listListings(query: {
    page?: number;
    limit?: number;
    status?: ListingStatus;
  }): Promise<Paginated<Record<string, unknown>>> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where: Prisma.ListingWhereInput = query.status ? { status: query.status } : {};
    const [rows, total] = await Promise.all([
      this.prisma.listing.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: { owner: { select: { displayName: true } }, category: { select: { name: true } } },
      }),
      this.prisma.listing.count({ where }),
    ]);
    return {
      items: rows.map((row) => ({
        id: row.id,
        title: row.title,
        slug: row.slug,
        status: row.status,
        ownerDisplayName: row.owner.displayName,
        categoryName: row.category.name,
        createdAt: row.createdAt.toISOString(),
      })),
      total,
      page,
      limit,
    };
  }

  async moderateListing(
    adminId: string,
    id: string,
    dto: { action: 'HIDE' | 'RESTORE' | 'REMOVE'; reason: string },
  ): Promise<Record<string, unknown>> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const listing = await tx.listing.findUnique({ where: { id } });
      if (listing === null) throw new NotFoundException(NOT_FOUND_LISTING);
      let nextStatus: ListingStatus;
      let deletedAt: Date | null = listing.deletedAt;
      if (dto.action === 'HIDE') {
        if (listing.status !== 'PUBLISHED' && listing.status !== 'PAUSED') {
          throw new ConflictException({
            code: 'LISTING_STATUS_INVALID',
            message: `A ${listing.status.toLowerCase()} listing cannot be hidden.`,
          });
        }
        nextStatus = 'UNDER_REVIEW';
      } else if (dto.action === 'RESTORE') {
        if (listing.status !== 'UNDER_REVIEW' && listing.status !== 'REMOVED') {
          throw new ConflictException({
            code: 'LISTING_STATUS_INVALID',
            message: `A ${listing.status.toLowerCase()} listing cannot be restored.`,
          });
        }
        nextStatus = 'PUBLISHED';
        deletedAt = null;
      } else {
        if (listing.status === 'REMOVED' || listing.status === 'DRAFT') {
          throw new ConflictException({
            code: 'LISTING_STATUS_INVALID',
            message: `A ${listing.status.toLowerCase()} listing cannot be removed.`,
          });
        }
        nextStatus = 'REMOVED';
        deletedAt = new Date();
      }
      const next = await tx.listing.update({
        where: { id },
        data: { status: nextStatus, deletedAt },
      });
      await this.writeAudit(tx, adminId, 'LISTING_MODERATION', 'LISTING', id, {
        action: dto.action,
        fromStatus: listing.status,
        toStatus: nextStatus,
        reason: dto.reason,
      });
      return next;
    });
    return { id: updated.id, status: updated.status };
  }

  // -- Disputes ----------------------------------------------------

  async listDisputes(query: {
    page?: number;
    limit?: number;
    status?: 'OPEN' | 'IN_REVIEW' | 'RESOLVED';
  }): Promise<Paginated<Record<string, unknown>>> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where: Prisma.DisputeWhereInput = query.status ? { status: query.status } : {};
    const [rows, total] = await Promise.all([
      this.prisma.dispute.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          booking: { include: { listing: { select: { title: true } } } },
          openedBy: { select: { displayName: true } },
        },
      }),
      this.prisma.dispute.count({ where }),
    ]);
    return {
      items: rows.map((row) => ({
        id: row.id,
        bookingId: row.bookingId,
        listingTitle: row.booking.listing.title,
        openedByDisplayName: row.openedBy.displayName,
        reason: row.reason,
        description: row.description,
        status: row.status,
        resolution: row.resolution,
        resolvedAt: row.resolvedAt === null ? null : row.resolvedAt.toISOString(),
        createdAt: row.createdAt.toISOString(),
      })),
      total,
      page,
      limit,
    };
  }

  async resolveDispute(
    adminId: string,
    id: string,
    dto: { resolution: DisputeResolution; resolutionNote: string },
  ): Promise<Record<string, unknown>> {
    const resolved = await this.prisma.$transaction(async (tx) => {
      await Promise.resolve(
        tx.$queryRaw`SELECT "id" FROM "disputes" WHERE "id" = ${id}::uuid FOR UPDATE`,
      );
      const dispute = await tx.dispute.findUnique({
        where: { id },
        include: {
          booking: { select: { id: true, status: true, ownerId: true, borrowerId: true } },
        },
      });
      if (dispute === null) throw new NotFoundException(NOT_FOUND_DISPUTE);
      if (dispute.status === 'RESOLVED') {
        throw new ConflictException({
          code: 'DISPUTE_ALREADY_RESOLVED',
          message: 'This dispute has already been resolved.',
        });
      }
      if (dispute.booking.status !== 'DISPUTED') {
        throw new ConflictException({
          code: 'BOOKING_STATUS_INVALID',
          message: 'The booking for this dispute is not disputed.',
        });
      }
      let preDisputeStatus: BookingStatus | null = null;
      if (dto.resolution === 'NO_VIOLATION') {
        const disputedEvent = await tx.bookingEvent.findFirst({
          where: { bookingId: dispute.bookingId, eventType: 'DISPUTED' },
          orderBy: { createdAt: 'desc' },
          select: { fromStatus: true },
        });
        preDisputeStatus = disputedEvent?.fromStatus ?? null;
      }
      const targetStatus = resolutionTargetStatus(dto.resolution, preDisputeStatus);
      await Promise.resolve(
        tx.$queryRaw`SELECT "id" FROM "bookings" WHERE "id" = ${dispute.bookingId}::uuid FOR UPDATE`,
      );
      const inside = await tx.booking.findUniqueOrThrow({ where: { id: dispute.bookingId } });
      if (inside.status !== 'DISPUTED') {
        throw new ConflictException({
          code: 'BOOKING_STATUS_INVALID',
          message: 'The booking for this dispute is not disputed.',
        });
      }
      const next = await tx.dispute.update({
        where: { id },
        data: {
          status: 'RESOLVED',
          resolution: dto.resolution,
          resolvedById: adminId,
          resolvedAt: new Date(),
        },
      });
      await tx.booking.update({ where: { id: dispute.bookingId }, data: { status: targetStatus } });
      await tx.bookingEvent.create({
        data: {
          bookingId: dispute.bookingId,
          actorId: adminId,
          eventType: 'DISPUTE_RESOLVED',
          fromStatus: 'DISPUTED',
          toStatus: targetStatus,
          note: dto.resolutionNote,
        },
      });
      const listingTitle = (
        await tx.booking.findUniqueOrThrow({
          where: { id: dispute.bookingId },
          include: { listing: { select: { title: true } } },
        })
      ).listing.title;
      for (const participantId of [dispute.booking.ownerId, dispute.booking.borrowerId]) {
        await this.notifications.createInTransaction(tx, {
          userId: participantId,
          type: 'DISPUTE_UPDATED',
          title: 'Your dispute was resolved',
          body: `The dispute on the ${listingTitle} booking was ${RESOLUTION_LABELS[dto.resolution]}.`,
          targetType: 'BOOKING',
          targetId: dispute.bookingId,
        });
      }
      await this.writeAudit(tx, adminId, 'DISPUTE_RESOLVED', 'DISPUTE', id, {
        resolution: dto.resolution,
        resolutionNote: dto.resolutionNote,
        bookingId: dispute.bookingId,
        toStatus: targetStatus,
      });
      return next;
    });
    return { id: resolved.id, status: resolved.status, resolution: resolved.resolution };
  }

  // -- Reviews -----------------------------------------------------

  async moderateReview(
    adminId: string,
    id: string,
    dto: { status: ReviewStatus; reason?: string },
  ): Promise<Record<string, unknown>> {
    if (dto.status === 'REJECTED' && (dto.reason === undefined || dto.reason.trim() === '')) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'A reason is required to hide a review.',
        details: [{ field: 'reason', message: 'A reason is required to hide a review.' }],
      });
    }
    if (dto.status === 'PENDING') {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'A review cannot be moved back to pending.',
        details: [{ field: 'status', message: 'A review cannot be moved back to pending.' }],
      });
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const review = await tx.review.findUnique({ where: { id } });
      if (review === null) throw new NotFoundException(NOT_FOUND_REVIEW);
      if (review.status !== 'PENDING') {
        throw new ConflictException({
          code: 'REVIEW_STATUS_INVALID',
          message: `A ${review.status.toLowerCase()} review cannot be moderated again.`,
        });
      }
      const next = await tx.review.update({ where: { id }, data: { status: dto.status } });
      await this.writeAudit(tx, adminId, 'REVIEW_MODERATION', 'REVIEW', id, {
        fromStatus: review.status,
        toStatus: dto.status,
        ...(dto.reason ? { reason: dto.reason } : {}),
      });
      return next;
    });
    return { id: updated.id, status: updated.status };
  }

  async listPendingReviews(query: {
    page?: number;
    limit?: number;
  }): Promise<Paginated<Record<string, unknown>>> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where: Prisma.ReviewWhereInput = { status: 'PENDING' };
    const [rows, total] = await Promise.all([
      this.prisma.review.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          reviewer: { select: { displayName: true } },
          reviewee: { select: { displayName: true } },
          booking: { include: { listing: { select: { title: true } } } },
        },
      }),
      this.prisma.review.count({ where }),
    ]);
    return {
      items: rows.map((row) => ({
        id: row.id,
        bookingId: row.bookingId,
        listingTitle: row.booking.listing.title,
        reviewerDisplayName: row.reviewer.displayName,
        revieweeDisplayName: row.reviewee.displayName,
        rating: row.rating,
        comment: row.comment,
        status: row.status,
        createdAt: row.createdAt.toISOString(),
      })),
      total,
      page,
      limit,
    };
  }

  // -- Categories --------------------------------------------------

  async listCategories(): Promise<Record<string, unknown>[]> {
    const rows = await this.prisma.category.findMany({
      orderBy: { name: 'asc' },
      include: { _count: { select: { listings: true } } },
    });
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      slug: row.slug,
      listingCount: row._count.listings,
    }));
  }

  async createCategory(
    adminId: string,
    dto: { name: string; slug: string },
  ): Promise<Record<string, unknown>> {
    const created = await this.prisma
      .$transaction(async (tx) => {
        const next = await tx.category.create({ data: { name: dto.name, slug: dto.slug } });
        await this.writeAudit(tx, adminId, 'CATEGORY_CREATED', 'CATEGORY', next.id, {
          name: dto.name,
          slug: dto.slug,
        });
        return next;
      })
      .catch((error: unknown) => {
        if (
          typeof error === 'object' &&
          error !== null &&
          'code' in error &&
          (error as { code?: unknown }).code === 'P2002'
        ) {
          throw new ConflictException({
            code: 'CATEGORY_SLUG_TAKEN',
            message: 'A category with this slug already exists.',
          });
        }
        throw error;
      });
    return { id: created.id, name: created.name, slug: created.slug };
  }

  async updateCategory(
    adminId: string,
    id: string,
    dto: { name: string },
  ): Promise<Record<string, unknown>> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const category = await tx.category.findUnique({ where: { id } });
      if (category === null) throw new NotFoundException(NOT_FOUND_CATEGORY);
      const next = await tx.category.update({ where: { id }, data: { name: dto.name } });
      await this.writeAudit(tx, adminId, 'CATEGORY_RENAMED', 'CATEGORY', id, {
        fromName: category.name,
        toName: dto.name,
        slug: category.slug,
      });
      return next;
    });
    return { id: updated.id, name: updated.name, slug: updated.slug };
  }

  // -- Audit logs --------------------------------------------------

  async listAuditLogs(query: {
    page?: number;
    limit?: number;
    actorId?: string;
    targetType?: TargetType;
    targetId?: string;
    action?: string;
    from?: string;
    to?: string;
  }): Promise<Paginated<Record<string, unknown>>> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where: Prisma.AuditLogWhereInput = {
      ...(query.actorId ? { actorId: query.actorId } : {}),
      ...(query.targetType ? { targetType: query.targetType } : {}),
      ...(query.targetId ? { targetId: query.targetId } : {}),
      ...(query.action ? { action: query.action } : {}),
      ...(query.from || query.to
        ? {
            createdAt: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lte: new Date(query.to) } : {}),
            },
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: { actor: { select: { displayName: true } } },
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    return {
      items: rows.map((row) => ({
        id: row.id,
        actorId: row.actorId,
        actorDisplayName: row.actor?.displayName ?? null,
        action: row.action,
        targetType: row.targetType,
        targetId: row.targetId,
        metadataJson: row.metadataJson,
        createdAt: row.createdAt.toISOString(),
      })),
      total,
      page,
      limit,
    };
  }

  // -- Helpers -----------------------------------------------------

  private async writeAudit(
    tx: Prisma.TransactionClient,
    actorId: string,
    action: string,
    targetType: TargetType,
    targetId: string,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    await tx.auditLog.create({
      data: {
        actorId,
        action,
        targetType,
        targetId,
        metadataJson: metadata as Prisma.InputJsonValue,
      },
    });
  }

  /**
   * Nobody can change their own status/role, and nobody can
   * change another admin's status or role — privilege changes
   * need a second admin's say-so outside this endpoint's
   * scope (and an admin cannot lock themself out).
   */
  private forbidProtectedUser(adminId: string, target: { id: string; role: UserRole }): void {
    if (target.id === adminId || target.role === 'ADMIN') {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'This account cannot be changed through this endpoint.',
      });
    }
  }
}
