import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  AccountStatus,
  DisputeResolution,
  ListingStatus,
  Prisma,
  ReportStatus,
  ReviewStatus,
  TargetType,
  UserRole,
} from '../generated/prisma/client';
import { PrismaService } from '../database/prisma.service';
import { SessionService } from '../auth/session.service';
import { NotificationsService } from '../notifications/notifications.service';
import { StorageService } from '../storage/storage.service';
import { AuditService } from '../common/audit.service';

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
  /**
   * Blueprint §20 rates, computed live from booking events,
   * audit rows and table counts. A rate is null when its
   * denominator is zero — never a fabricated 0. Activation =
   * verified members who completed a profile area or took a
   * first action (listing or booking request) / all members.
   * Request conversion = booking requests / listing views
   * (first-party analytics_events, owner views excluded).
   */
  analytics: {
    listingConversion: number | null;
    approvalRate: number | null;
    completionRate: number | null;
    cancellationRate: number | null;
    disputeRate: number | null;
    repeatUsageRate: number | null;
    medianTimeToFirstResponseHours: number | null;
    medianSafetyResponseHours: number | null;
    activationRate: number | null;
    requestConversionRate: number | null;
    listingViews: number;
    bookingRequests: number;
  };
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

/** How recent the acting admin's password proof must be for a
 * role change (correction C, blueprint §12.1). */
const REAUTH_WINDOW_MS = 15 * 60 * 1000;

const RESOLUTION_LABELS: Record<DisputeResolution, string> = {
  RESOLVED_RETURNED: 'resolved — the item was returned',
  RESOLVED_COMPENSATION_OFF_PLATFORM: 'resolved — compensation agreed off-platform',
  NO_VIOLATION: 'resolved — no violation found',
  ACCOUNT_ACTION: 'resolved — account action taken',
  UNRESOLVED: 'closed as unresolved',
};

/**
 * The booking outcome a dispute resolution requires (correction
 * A3). The moderation finding and the booking outcome are
 * separate: the finding alone determines the outcome for four
 * resolutions, and NO_VIOLATION (no violation found) requires
 * the staff member to choose explicitly. Every resolution is
 * terminal — the booking moves to COMPLETED or CANCELLED and is
 * never restored to a live state. A combination the finding does
 * not allow is refused instead of silently inferred.
 */
function validateResolutionOutcome(
  resolution: DisputeResolution,
  bookingOutcome: 'COMPLETED' | 'CANCELLED',
): void {
  const allowed: Record<DisputeResolution, Array<'COMPLETED' | 'CANCELLED'>> = {
    RESOLVED_RETURNED: ['COMPLETED'],
    RESOLVED_COMPENSATION_OFF_PLATFORM: ['COMPLETED'],
    NO_VIOLATION: ['COMPLETED', 'CANCELLED'],
    ACCOUNT_ACTION: ['CANCELLED'],
    UNRESOLVED: ['CANCELLED'],
  };
  if (!allowed[resolution].includes(bookingOutcome)) {
    throw new BadRequestException({
      code: 'VALIDATION_ERROR',
      message: `A ${resolution.toLowerCase()} resolution cannot ${bookingOutcome === 'COMPLETED' ? 'complete' : 'cancel'} the booking.`,
      details: [
        {
          field: 'bookingOutcome',
          message: `A ${resolution.toLowerCase()} resolution cannot ${bookingOutcome === 'COMPLETED' ? 'complete' : 'cancel'} the booking.`,
        },
      ],
    });
  }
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
    private readonly storage: StorageService,
    private readonly audit: AuditService,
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
    const analytics = await this.getAnalytics();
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
      analytics,
    };
  }

  /**
   * Blueprint §20 metrics from first-party records only:
   * booking_events carries every decision, audit_logs every
   * first moderation action on a report. Definitions:
   * approval = ever-approved / owner-decided (approved or
   * rejected); completion/cancellation are over ever-approved;
   * dispute = bookings with a dispute / bookings that reached
   * ACTIVE or COMPLETED; listing conversion = ever-published /
   * all listings created; repeat usage = participants in 2+
   * bookings / participants in 1+.
   */
  private async getAnalytics(): Promise<DashboardResponse['analytics']> {
    const rows = await this.prisma.$queryRaw<
      {
        listings_total: bigint;
        listings_published: bigint;
        approved: bigint;
        decided: bigint;
        completed: bigint;
        cancelled_after_approval: bigint;
        disputed: bigint;
        reached_active: bigint;
        repeat_users: bigint;
        participant_users: bigint;
        median_response_hours: number | null;
        median_safety_hours: number | null;
        members_total: bigint;
        members_activated: bigint;
        listing_views: bigint;
        booking_requests: bigint;
      }[]
    >`
      WITH approved AS (
        SELECT DISTINCT booking_id FROM booking_events WHERE event_type = 'APPROVED'
      ),
      decided AS (
        SELECT DISTINCT booking_id FROM booking_events
        WHERE event_type IN ('APPROVED', 'REJECTED')
      ),
      first_response AS (
        SELECT b.id,
          EXTRACT(EPOCH FROM (
            MIN(e.created_at) FILTER (WHERE e.event_type IN ('APPROVED', 'REJECTED'))
            - MIN(e.created_at) FILTER (WHERE e.event_type = 'REQUESTED')
          )) / 3600 AS hours
        FROM bookings b JOIN booking_events e ON e.booking_id = b.id
        GROUP BY b.id
      ),
      first_moderation AS (
        SELECT r.id,
          EXTRACT(EPOCH FROM (MIN(a.created_at) - r.created_at)) / 3600 AS hours
        FROM reports r
        JOIN audit_logs a ON a.target_type = 'REPORT' AND a.target_id = r.id
          AND a.action = 'REPORT_STATUS'
        GROUP BY r.id, r.created_at
      ),
      participation AS (
        SELECT user_id, COUNT(*) AS bookings FROM (
          SELECT borrower_id AS user_id FROM bookings
          UNION ALL SELECT owner_id FROM bookings
        ) sides GROUP BY user_id
      )
      SELECT
        (SELECT COUNT(*) FROM listings) AS listings_total,
        (SELECT COUNT(*) FROM listings WHERE published_at IS NOT NULL) AS listings_published,
        (SELECT COUNT(*) FROM approved) AS approved,
        (SELECT COUNT(*) FROM decided) AS decided,
        (SELECT COUNT(*) FROM bookings WHERE status = 'COMPLETED') AS completed,
        (SELECT COUNT(*) FROM bookings b JOIN approved a ON a.booking_id = b.id
          WHERE b.status = 'CANCELLED') AS cancelled_after_approval,
        (SELECT COUNT(DISTINCT booking_id) FROM disputes) AS disputed,
        (SELECT COUNT(DISTINCT booking_id) FROM booking_events
          WHERE to_status IN ('ACTIVE', 'COMPLETED')) AS reached_active,
        (SELECT COUNT(*) FROM participation WHERE bookings >= 2) AS repeat_users,
        (SELECT COUNT(*) FROM participation) AS participant_users,
        (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY hours)
          FROM first_response WHERE hours IS NOT NULL) AS median_response_hours,
        (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY hours)
          FROM first_moderation) AS median_safety_hours,
        (SELECT COUNT(*) FROM users WHERE deleted_at IS NULL) AS members_total,
        (SELECT COUNT(*) FROM users u
          WHERE u.deleted_at IS NULL AND u.email_verified_at IS NOT NULL
            AND (EXISTS (SELECT 1 FROM user_profiles p
                          WHERE p.user_id = u.id AND p.approximate_area IS NOT NULL)
              OR EXISTS (SELECT 1 FROM listings l WHERE l.owner_id = u.id)
              OR EXISTS (SELECT 1 FROM bookings b WHERE b.borrower_id = u.id))
        ) AS members_activated,
        (SELECT COUNT(*) FROM analytics_events WHERE type = 'listing_view') AS listing_views,
        (SELECT COUNT(*) FROM analytics_events WHERE type = 'booking_requested') AS booking_requests
    `;
    const row = rows[0];
    const rate = (num: bigint, den: bigint): number | null =>
      den === 0n ? null : Math.round((Number(num) / Number(den)) * 10000) / 10000;
    const hours = (value: number | null): number | null =>
      value === null ? null : Math.round(value * 100) / 100;
    return {
      listingConversion: rate(row.listings_published, row.listings_total),
      approvalRate: rate(row.approved, row.decided),
      completionRate: rate(row.completed, row.approved),
      cancellationRate: rate(row.cancelled_after_approval, row.approved),
      disputeRate: rate(row.disputed, row.reached_active),
      repeatUsageRate: rate(row.repeat_users, row.participant_users),
      medianTimeToFirstResponseHours: hours(row.median_response_hours),
      medianSafetyResponseHours: hours(row.median_safety_hours),
      activationRate: rate(row.members_activated, row.members_total),
      requestConversionRate: rate(row.booking_requests, row.listing_views),
      listingViews: Number(row.listing_views),
      bookingRequests: Number(row.booking_requests),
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
      // The reporter is told the outcome (the Safety page
      // promises a notification). Assignment-only updates with
      // no status change do not notify. The staff note is
      // internal and is never copied into the notification.
      if (dto.status !== report.status) {
        const outcome =
          dto.status === 'ACTION_TAKEN'
            ? 'A moderator reviewed your report and took action. Thank you for keeping BorrowBox safe.'
            : dto.status === 'DISMISSED'
              ? 'A moderator reviewed your report and closed it without action.'
              : dto.status === 'IN_REVIEW'
                ? 'A moderator is now reviewing your report.'
                : 'Your report was reopened for another look.';
        await this.notifications.createInTransaction(tx, {
          userId: report.reporterId,
          type: 'REPORT_UPDATED',
          title: 'Update on your report',
          body: outcome,
          targetType: 'REPORT',
          targetId: id,
        });
      }
      return next;
    });
    return { id: updated.id, status: updated.status, assignedToId: updated.assignedToId };
  }

  /**
   * Staff case view for a report (correction B).
   *
   * Moderators and admins only — the controller enforces the
   * role, and the reporter keeps using the participant routes.
   * The view carries the reported target's summary and the
   * report's evidence attachments (private delivery through
   * the existing reporter/staff-only route). Reading a case is
   * a sensitive staff action, so it writes one audit row in
   * the same transaction as the read.
   */
  async getReportCase(staffId: string, id: string): Promise<Record<string, unknown>> {
    return this.prisma.$transaction(async (tx) => {
      const report = await tx.report.findUnique({
        where: { id },
        include: {
          reporter: { select: { displayName: true } },
          assignedTo: { select: { displayName: true } },
        },
      });
      if (report === null) throw new NotFoundException(NOT_FOUND_REPORT);
      let targetSummary: string | null = null;
      if (report.targetType === 'LISTING') {
        const listing = await tx.listing.findUnique({
          where: { id: report.targetId },
          select: { title: true },
        });
        targetSummary = listing?.title ?? null;
      } else if (report.targetType === 'USER') {
        const target = await tx.user.findUnique({
          where: { id: report.targetId },
          select: { displayName: true },
        });
        targetSummary = target?.displayName ?? null;
      } else if (report.targetType === 'BOOKING') {
        const booking = await tx.booking.findUnique({
          where: { id: report.targetId },
          include: { listing: { select: { title: true } } },
        });
        targetSummary = booking?.listing.title ?? null;
      } else if (report.targetType === 'MESSAGE') {
        const message = await tx.message.findUnique({
          where: { id: report.targetId },
          include: { sender: { select: { displayName: true } } },
        });
        targetSummary =
          message === null ? null : `${message.sender.displayName}: ${message.body.slice(0, 200)}`;
      } else if (report.targetType === 'REVIEW') {
        const review = await tx.review.findUnique({
          where: { id: report.targetId },
          select: { comment: true, rating: true },
        });
        targetSummary =
          review === null
            ? null
            : `${review.rating}/5${review.comment === null ? '' : ` — ${review.comment.slice(0, 200)}`}`;
      }
      const attachments = await tx.attachment.findMany({
        where: { targetType: 'REPORT', targetId: id, removedAt: null },
        orderBy: { createdAt: 'asc' },
        include: { uploader: { select: { displayName: true } } },
      });
      await this.writeAudit(tx, staffId, 'REPORT_VIEWED', 'REPORT', id, {
        targetType: report.targetType,
      });
      return {
        id: report.id,
        reporterId: report.reporterId,
        reporterDisplayName: report.reporter.displayName,
        targetType: report.targetType,
        targetId: report.targetId,
        targetSummary,
        reason: report.reason,
        description: report.description,
        status: report.status,
        assignedToId: report.assignedToId,
        assigneeDisplayName: report.assignedTo?.displayName ?? null,
        createdAt: report.createdAt.toISOString(),
        updatedAt: report.updatedAt.toISOString(),
        evidence: attachments.map((row) => ({
          id: row.id,
          uploaderDisplayName: row.uploader.displayName,
          mimeType: row.mimeType,
          sizeBytes: row.sizeBytes,
          createdAt: row.createdAt.toISOString(),
          url: `/api/v1/reports/${report.id}/evidence/${row.id}`,
        })),
      };
    });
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
    actorRole: UserRole,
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
      // Moderators restrict/suspend ordinary accounts only
      // (blueprint §3, "within assigned scope"): staff
      // accounts are admin territory.
      if (actorRole === 'MODERATOR' && target.role !== 'USER') {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Moderators can only change ordinary user accounts.',
        });
      }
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

  /**
   * Change a user's role (correction C: recent reauthentication).
   *
   * A role change needs a fresh password proof from the acting
   * admin: their current session must have authenticated within
   * the last 15 minutes, or the change is refused with 403
   * REAUTH_REQUIRED (re-login, then retry). An old session must
   * not silently inherit increased privileges — and the target's
   * sessions are all revoked after the change, so a promoted or
   * demoted user picks the new role up at their next login
   * instead of keeping a live session with the old role.
   */
  async updateUserRole(
    adminId: string,
    sessionId: string,
    id: string,
    dto: { role: UserRole; reason: string },
  ): Promise<Record<string, unknown>> {
    const session = await this.prisma.session.findUnique({ where: { id: sessionId } });
    const authenticatedAt = session?.authenticatedAt?.getTime() ?? 0;
    if (Date.now() - authenticatedAt > REAUTH_WINDOW_MS) {
      throw new ForbiddenException({
        code: 'REAUTH_REQUIRED',
        message:
          'Please log in again to change a user role — your last login was more than 15 minutes ago.',
      });
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const target = await tx.user.findUnique({ where: { id } });
      if (target === null) throw new NotFoundException(NOT_FOUND_USER);
      this.forbidProtectedUser(adminId, target);
      // Phase 11.2: administrator capabilities require MFA.
      // Promotion to ADMIN needs a confirmed TOTP credential,
      // unless no active admin exists yet (bootstrap).
      if (dto.role === 'ADMIN' && target.role !== 'ADMIN') {
        const credential = await tx.mfaCredential.findUnique({ where: { userId: id } });
        const activeAdmins = await tx.user.count({
          where: { role: 'ADMIN', status: 'ACTIVE', deletedAt: null },
        });
        if (credential?.confirmedAt == null && activeAdmins > 0) {
          throw new ForbiddenException({
            code: 'MFA_ENROLLMENT_REQUIRED',
            message:
              'This member must enroll in MFA (as a moderator first) before becoming an administrator.',
          });
        }
      }
      const next = await tx.user.update({ where: { id }, data: { role: dto.role } });
      await this.writeAudit(tx, adminId, 'USER_ROLE', 'USER', id, {
        fromRole: target.role,
        toRole: dto.role,
        reason: dto.reason,
      });
      return next;
    });
    await this.sessions.revokeAll(id);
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
      // Correction (review A1): moderation takes the listing row
      // lock — the same lock approveBooking takes, in the same
      // order (listing first) — so a removal and an approval
      // serialize instead of racing. The state is re-read under
      // the lock.
      await Promise.resolve(
        tx.$queryRaw`SELECT "id" FROM "listings" WHERE "id" = ${id}::uuid FOR UPDATE`,
      );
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

  /**
   * Staff case view for a dispute (correction B).
   *
   * Moderators and admins only. The view carries the booking
   * with its timeline (every booking event, oldest first), the
   * booking's evidence attachments (delivered through the
   * explicitly authorized admin route below — the ordinary
   * booking evidence route stays participant-only), and the
   * staff-only resolution note once resolved. Participants
   * keep their own booking view, which shows only the generic
   * resolution summary. Reading a case writes one audit row
   * in the same transaction as the read.
   */
  async getDisputeCase(staffId: string, id: string): Promise<Record<string, unknown>> {
    return this.prisma.$transaction(async (tx) => {
      const dispute = await tx.dispute.findUnique({
        where: { id },
        include: {
          booking: {
            include: {
              listing: { select: { title: true } },
              owner: { select: { displayName: true } },
              borrower: { select: { displayName: true } },
            },
          },
          openedBy: { select: { displayName: true } },
          resolvedBy: { select: { displayName: true } },
        },
      });
      if (dispute === null) throw new NotFoundException(NOT_FOUND_DISPUTE);
      const events = await tx.bookingEvent.findMany({
        where: { bookingId: dispute.bookingId },
        orderBy: { createdAt: 'asc' },
        include: { actor: { select: { displayName: true } } },
      });
      const attachments = await tx.attachment.findMany({
        where: { targetType: 'BOOKING', targetId: dispute.bookingId, removedAt: null },
        orderBy: { createdAt: 'asc' },
        include: { uploader: { select: { displayName: true } } },
      });
      await this.writeAudit(tx, staffId, 'DISPUTE_VIEWED', 'DISPUTE', id, {
        bookingId: dispute.bookingId,
      });
      return {
        id: dispute.id,
        bookingId: dispute.bookingId,
        listingTitle: dispute.booking.listing.title,
        ownerId: dispute.booking.ownerId,
        ownerDisplayName: dispute.booking.owner.displayName,
        borrowerId: dispute.booking.borrowerId,
        borrowerDisplayName: dispute.booking.borrower.displayName,
        reason: dispute.reason,
        description: dispute.description,
        status: dispute.status,
        resolution: dispute.resolution,
        resolutionNote: dispute.resolutionNote,
        openedByDisplayName: dispute.openedBy.displayName,
        resolvedByDisplayName: dispute.resolvedBy?.displayName ?? null,
        resolvedAt: dispute.resolvedAt === null ? null : dispute.resolvedAt.toISOString(),
        createdAt: dispute.createdAt.toISOString(),
        booking: {
          id: dispute.booking.id,
          status: dispute.booking.status,
          startAt: dispute.booking.startAt.toISOString(),
          endAt: dispute.booking.endAt.toISOString(),
          createdAt: dispute.booking.createdAt.toISOString(),
        },
        timeline: events.map((event) => ({
          id: event.id,
          eventType: event.eventType,
          fromStatus: event.fromStatus,
          toStatus: event.toStatus,
          note: event.note,
          actorDisplayName: event.actor?.displayName ?? null,
          createdAt: event.createdAt.toISOString(),
        })),
        evidence: attachments.map((row) => ({
          id: row.id,
          uploaderDisplayName: row.uploader.displayName,
          mimeType: row.mimeType,
          sizeBytes: row.sizeBytes,
          createdAt: row.createdAt.toISOString(),
          url: `/api/v1/admin/bookings/${dispute.bookingId}/evidence/${row.id}`,
        })),
      };
    });
  }

  /**
   * Staff delivery of one booking evidence file (correction B).
   * The ordinary booking evidence route is participant-only;
   * this one is explicitly authorized for staff through the
   * case view, and the access itself is audited. Returns null
   * when the booking or the attachment does not exist.
   */
  async getBookingEvidenceForStaff(
    staffId: string,
    bookingId: string,
    attachmentId: string,
  ): Promise<{ path: string; mime: string } | null> {
    const file = await this.prisma.$transaction(async (tx) => {
      const booking = await tx.booking.findUnique({ where: { id: bookingId } });
      if (booking === null) return null;
      const attachment = await tx.attachment.findUnique({ where: { id: attachmentId } });
      if (
        attachment === null ||
        attachment.targetType !== 'BOOKING' ||
        attachment.targetId !== bookingId ||
        attachment.removedAt !== null
      ) {
        return null;
      }
      await this.writeAudit(tx, staffId, 'BOOKING_EVIDENCE_VIEWED', 'BOOKING', bookingId, {
        attachmentId,
      });
      return this.storage.resolveEvidence(attachment.storageKey);
    });
    return file;
  }

  async readEvidenceFile(path: string): Promise<Buffer> {
    return this.storage.readImageFile(path);
  }

  async resolveDispute(
    adminId: string,
    id: string,
    dto: {
      resolution: DisputeResolution;
      bookingOutcome: 'COMPLETED' | 'CANCELLED';
      resolutionNote: string;
    },
  ): Promise<Record<string, unknown>> {
    // Correction (review A3): the finding alone never restores
    // a booking to a live state. The outcome is an explicit,
    // validated terminal choice.
    validateResolutionOutcome(dto.resolution, dto.bookingOutcome);
    const targetStatus = dto.bookingOutcome;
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
      const resolvedAt = new Date();
      const next = await tx.dispute.update({
        where: { id },
        data: {
          status: 'RESOLVED',
          resolution: dto.resolution,
          // Staff-only note, stored on the dispute row. The
          // participants see only the generic summary below.
          resolutionNote: dto.resolutionNote,
          resolvedById: adminId,
          resolvedAt,
        },
      });
      // The original return/completion time is immutable: a
      // post-return case resolved to COMPLETED keeps the stored
      // completedAt/returnedAt, so the 7-day dispute window is
      // never restarted by a staff decision. Completion times
      // are only initialized when this decision really completes
      // a booking that had not finished (a live dispute). The
      // moderation instant lives on the dispute row (resolvedAt).
      await tx.booking.update({
        where: { id: dispute.bookingId },
        data: {
          status: targetStatus,
          ...(targetStatus === 'COMPLETED'
            ? {
                completedAt: inside.completedAt ?? resolvedAt,
                returnedAt: inside.returnedAt ?? inside.completedAt ?? resolvedAt,
              }
            : { cancelledAt: inside.cancelledAt ?? resolvedAt }),
        },
      });
      // Participant-facing summary: the generic resolution label,
      // never the staff note.
      const summary = `Resolved — ${RESOLUTION_LABELS[dto.resolution]}`;
      await tx.bookingEvent.create({
        data: {
          bookingId: dispute.bookingId,
          actorId: adminId,
          eventType: 'DISPUTE_RESOLVED',
          fromStatus: 'DISPUTED',
          toStatus: targetStatus,
          note: summary,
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
        bookingOutcome: dto.bookingOutcome,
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
    await this.audit.append(tx, { actorId, action, targetType, targetId, metadata });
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
