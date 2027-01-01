import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, type BookingStatus } from '../generated/prisma/client';
import { PrismaService } from '../database/prisma.service';
import type { Env } from '../config/env.validation';
import {
  allowedActor,
  CONFIRMED_BOOKING_STATUSES,
  isDisputableBooking,
  type BookingAction,
} from './booking-policy';
import {
  BOOKING_INCLUDE,
  toBookingDetail,
  toBookingSummary,
  type BookingDetailResponse,
  type BookingSummaryResponse,
  type EvidenceResponse,
} from './booking-serializers';
import type { BookingDecisionDto } from './dto/booking-decision.dto';
import type { CreateBookingDto } from './dto/create-booking.dto';
import type { HandoverNotesDto } from './dto/handover-notes.dto';
import type { OpenDisputeDto } from './dto/open-dispute.dto';
import {
  declaredMatchesDetected,
  detectImageType,
  type UploadedImageFile,
} from '../storage/image-validation';
import { NotificationsService } from '../notifications/notifications.service';
import { AuditService } from '../common/audit.service';
import { lockUserPair } from '../common/user-pair-lock';
import { agreementTermsChanged, snapshotAgreement, type AgreementSnapshot } from './agreement';
import {
  findIdempotentReplay,
  idempotencyRequestHash,
  lockIdempotencyKey,
  storeIdempotentResponse,
} from '../common/idempotency';
import {
  InvalidImageError,
  processListingImage,
  type ProcessedImage,
} from '../storage/image-processing';
import { StorageService } from '../storage/storage.service';

export interface PaginatedBookings {
  items: BookingSummaryResponse[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

const NOT_FOUND = { code: 'NOT_FOUND', message: 'Booking not found.' };

/** States in which the booking is live enough for private
 * evidence (handover photos, dispute evidence). A PENDING
 * request has nothing to photograph yet; terminal bookings
 * keep their history read-only. */
const EVIDENCE_STATUSES: string[] = [
  'APPROVED',
  'READY_FOR_PICKUP',
  'ACTIVE',
  'RETURN_REQUESTED',
  'DISPUTED',
];

/** Dispute eligibility (live states, plus COMPLETED for exactly
 * 7 days after the original return) lives in booking-policy.ts
 * as isDisputableBooking, so the window rule has one home. */

/** At most 8 evidence photos per booking — the same bound as
 * listing images (blueprint §12.4). */
const MAX_EVIDENCE_PER_BOOKING = 8;

function isOverlapRejection(error: unknown): boolean {
  // The GiST exclusion constraint (23P01) or, rarely, a PostgreSQL
  // deadlock abort (40P01) when two approvals race — the same
  // invariant as the Phase 2 database concurrency test.
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    return error.code === 'P2002' || error.code === 'P2003';
  }
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    const message = (error as { message?: unknown }).message;
    return (
      (code === '23P01' || code === '40P01') &&
      typeof message === 'string' &&
      (message.includes('bookings_no_overlapping_confirmed') ||
        message.includes('deadlock detected'))
    );
  }
  return false;
}

@Injectable()
export class BookingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly storage: StorageService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  // -- Reads -------------------------------------------------------

  async listMyBookings(
    userId: string,
    role: 'borrowed' | 'lent',
    status: string | undefined,
    page: number,
    limit: number,
    range?: { from?: Date; to?: Date },
  ): Promise<PaginatedBookings> {
    // Expire the caller's stale PENDING bookings BEFORE querying,
    // so the status filter and the total match the states actually
    // returned: otherwise a stale booking would be counted as
    // PENDING but displayed as EXPIRED. (The post-query expiry
    // below only covers the sub-second window where a start
    // passes between this step and the query.)
    const staleIds = await this.prisma.booking.findMany({
      where: {
        status: 'PENDING',
        startAt: { lte: new Date() },
        ...(role === 'borrowed' ? { borrowerId: userId } : { ownerId: userId }),
      },
      select: { id: true },
    });
    await this.expireStalePendingBookings({ id: { in: staleIds.map((row) => row.id) } });
    const where: Prisma.BookingWhereInput = {
      ...(role === 'borrowed' ? { borrowerId: userId } : { ownerId: userId }),
      ...(status !== undefined
        ? { status: status as Prisma.EnumBookingStatusFilter['equals'] }
        : {}),
      // Calendar date-range retrieval (Phase 12): half-open
      // overlap with [from, to), no 50-per-side cutoff.
      ...(range?.from !== undefined ? { endAt: { gt: range.from } } : {}),
      ...(range?.to !== undefined ? { startAt: { lt: range.to } } : {}),
    };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.booking.count({ where }),
      this.prisma.booking.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          listing: { include: { images: true } },
          owner: {
            include: { profile: true, identityVerification: { select: { status: true } } },
          },
          borrower: {
            include: { profile: true, identityVerification: { select: { status: true } } },
          },
        },
      }),
    ]);
    // Lazy expiry: reconcile the bookings being returned so a
    // request whose start passed does not still show as PENDING.
    await this.expireStalePendingBookings({ id: { in: rows.map((row) => row.id) } });
    const fresh = rows.map((row) =>
      row.status === 'PENDING' && row.startAt <= new Date()
        ? { ...row, status: 'EXPIRED' as const }
        : row,
    );
    return {
      items: fresh.map((row) => toBookingSummary(row)),
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    };
  }

  async getBookingDetail(userId: string, id: string): Promise<BookingDetailResponse> {
    const booking = await this.loadBookingForParticipant(userId, id);
    await this.expireStalePendingBookings({ id: { in: [id] } });
    const fresh =
      booking.status === 'PENDING' && booking.startAt <= new Date()
        ? await this.prisma.booking.findUnique({
            where: { id },
            include: BOOKING_INCLUDE,
          })
        : booking;
    if (fresh === null) throw new NotFoundException(NOT_FOUND);
    const evidence = await this.prisma.attachment.findMany({
      where: { targetType: 'BOOKING', targetId: id, removedAt: null },
      orderBy: { createdAt: 'asc' },
      select: { id: true, mimeType: true, sizeBytes: true, createdAt: true },
    });
    return toBookingDetail(fresh, evidence);
  }

  // -- Request -----------------------------------------------------

  async requestBooking(
    userId: string,
    listingId: string,
    dto: CreateBookingDto,
    idempotencyKey: string | null = null,
  ): Promise<BookingDetailResponse> {
    const requestHash = idempotencyRequestHash({ listingId, ...dto });
    if (idempotencyKey !== null) {
      const replay = await this.prisma.$transaction(async (tx) =>
        findIdempotentReplay<{ bookingId: string }>(
          tx,
          userId,
          'booking.create',
          idempotencyKey,
          requestHash,
        ),
      );
      if (replay !== null) return this.getBookingDetail(userId, replay.bookingId);
    }
    const listing = await this.prisma.listing.findUnique({
      where: { id: listingId },
      include: { owner: { select: { id: true, status: true } } },
    });
    if (listing === null || listing.deletedAt !== null) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Listing not found.' });
    }
    if (listing.ownerId === userId) {
      throw new ForbiddenException({
        code: 'SELF_BOOKING',
        message: 'You cannot book your own listing.',
      });
    }
    if (listing.status !== 'PUBLISHED') {
      // Hidden listings do not leak their existence to non-owners.
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Listing not found.' });
    }
    const borrower = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { status: true, emailVerifiedAt: true },
    });
    if (borrower !== null && borrower.emailVerifiedAt === null) {
      throw new ForbiddenException({
        code: 'EMAIL_NOT_VERIFIED',
        message: 'Verify your email address before requesting a booking.',
      });
    }
    if (borrower === null || borrower.status !== 'ACTIVE') {
      throw new ConflictException({
        code: 'ACCOUNT_NOT_ACTIVE',
        message: 'Your account is not active, so you cannot request a booking.',
      });
    }
    // Borrowing requires an admin-approved identity (NID)
    // verification; listing items does not.
    const identity = await this.prisma.identityVerification.findUnique({
      where: { userId },
      select: { status: true },
    });
    if (identity?.status !== 'APPROVED') {
      throw new ForbiddenException({
        code: 'ID_NOT_VERIFIED',
        message: 'Verify your ID before borrowing. You can do it from your profile.',
      });
    }
    if (listing.owner.status !== 'ACTIVE') {
      throw new ConflictException({
        code: 'ACCOUNT_NOT_ACTIVE',
        message: 'This listing belongs to an account that is not active.',
      });
    }
    // Blocking (blueprint §24): if the owner blocked the
    // borrower, the listing answers like a hidden one — the
    // block itself is not revealed. If the borrower blocked
    // the owner, say so plainly so they can unblock first.
    const blocks = await this.prisma.userBlock.findMany({
      where: {
        OR: [
          { blockerId: listing.ownerId, blockedId: userId },
          { blockerId: userId, blockedId: listing.ownerId },
        ],
      },
      select: { blockerId: true },
    });
    if (blocks.some((block) => block.blockerId === listing.ownerId)) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Listing not found.' });
    }
    if (blocks.length > 0) {
      throw new ConflictException({
        code: 'BLOCKED',
        message: 'You have blocked this member. Unblock them before requesting a booking.',
      });
    }
    const startAt = new Date(dto.startAt);
    const endAt = new Date(dto.endAt);
    const now = new Date();
    const details: Array<{ field: string; message: string }> = [];
    if (Number.isNaN(startAt.getTime()) || Number.isNaN(endAt.getTime())) {
      details.push({ field: 'startAt', message: 'Start and end must be valid dates.' });
    } else {
      if (!(startAt < endAt)) {
        details.push({ field: 'endAt', message: 'End must be after the start.' });
      }
      if (startAt <= now) {
        details.push({ field: 'startAt', message: 'The booking must start in the future.' });
      }
      const maxDays = this.config.get('BOOKING_MAX_DAYS', { infer: true });
      const days = (endAt.getTime() - startAt.getTime()) / (1000 * 60 * 60 * 24);
      if (days > maxDays) {
        details.push({
          field: 'endAt',
          message: `A booking can last at most ${maxDays} days.`,
        });
      }
    }
    if (details.length > 0) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'The booking dates are invalid.',
        details,
      });
    }
    if (await this.hasBlockingBooking(listingId, startAt, endAt)) {
      throw new ConflictException({
        code: 'BOOKING_CONFLICT',
        message: 'Those dates are already booked for this item.',
      });
    }
    if (await this.hasBlockingBlock(listingId, startAt, endAt)) {
      throw new ConflictException({
        code: 'AVAILABILITY_CONFLICT',
        message: 'The owner has blocked those dates.',
      });
    }
    const created = await this.prisma.$transaction(async (tx) => {
      // Correction (review A1/A2): the request is created under
      // the listing row lock, so two identical submissions racing
      // each other cannot both create a PENDING booking. A retry
      // of the same request (same borrower, listing and dates)
      // returns the booking that already exists instead of
      // creating a second one; the overlap and block checks are
      // re-run inside the same lock, so a concurrent approval or
      // block replacement cannot slip between the pre-check and
      // the insert.
      await Promise.resolve(
        tx.$queryRaw`SELECT "id" FROM "listings" WHERE "id" = ${listingId}::uuid FOR UPDATE`,
      );
      if (idempotencyKey !== null) {
        await lockIdempotencyKey(tx, userId, 'booking.create', idempotencyKey);
        const replay = await findIdempotentReplay<{ bookingId: string }>(
          tx,
          userId,
          'booking.create',
          idempotencyKey,
          requestHash,
        );
        if (replay !== null) {
          return tx.booking.findUniqueOrThrow({
            where: { id: replay.bookingId },
            include: BOOKING_INCLUDE,
          });
        }
      }
      const existing = await tx.booking.findFirst({
        where: {
          listingId,
          borrowerId: userId,
          startAt,
          endAt,
          status: 'PENDING',
        },
      });
      if (existing !== null) {
        // Duplicate retry racing the original creation: return
        // the booking that already exists instead of creating a
        // second one. (A retry arriving after the listing left
        // PUBLISHED is refused by the privacy-preserving
        // pre-check above, exactly as before this follow-up.)
        return tx.booking.findUniqueOrThrow({
          where: { id: existing.id },
          include: BOOKING_INCLUDE,
        });
      }
      // Follow-up (review §2): the pre-checks above read the
      // listing and both users before waiting for the lock, so a
      // pause, removal or moderation hide that commits while
      // this request queues would be invisible and the request
      // would still be created on a non-published listing.
      // Revalidate on current state, through the transaction,
      // before creating anything: visibility, deletion,
      // ownership and participant eligibility, with the same
      // privacy-preserving responses as the pre-checks. The
      // owner recorded on the booking is the re-read owner.
      const current = await tx.listing.findUnique({
        where: { id: listingId },
        include: { owner: { select: { id: true, status: true } } },
      });
      if (current === null || current.deletedAt !== null || current.status !== 'PUBLISHED') {
        // Hidden listings do not leak their existence to non-owners.
        throw new NotFoundException({ code: 'NOT_FOUND', message: 'Listing not found.' });
      }
      if (current.ownerId === userId) {
        throw new ForbiddenException({
          code: 'SELF_BOOKING',
          message: 'You cannot book your own listing.',
        });
      }
      const currentBorrower = await tx.user.findUnique({
        where: { id: userId },
        select: { status: true },
      });
      if (currentBorrower === null || currentBorrower.status !== 'ACTIVE') {
        throw new ConflictException({
          code: 'ACCOUNT_NOT_ACTIVE',
          message: 'Your account is not active, so you cannot request a booking.',
        });
      }
      if (current.owner.status !== 'ACTIVE') {
        throw new ConflictException({
          code: 'ACCOUNT_NOT_ACTIVE',
          message: 'This listing belongs to an account that is not active.',
        });
      }
      // Regression fix (independent review): the block check
      // above ran before waiting for the listing lock, so a
      // block committed while this request queued was invisible
      // and the request was still created. Serialize with
      // block/unblock on the participant pair (listing lock
      // first, pair lock second — see user-pair-lock.ts) and
      // re-read both block directions before creating anything.
      // A losing request leaves no booking, event or
      // notification, and keeps the same privacy responses.
      await lockUserPair(tx, userId, current.ownerId);
      const currentBlocks = await tx.userBlock.findMany({
        where: {
          OR: [
            { blockerId: current.ownerId, blockedId: userId },
            { blockerId: userId, blockedId: current.ownerId },
          ],
        },
        select: { blockerId: true },
      });
      if (currentBlocks.some((block) => block.blockerId === current.ownerId)) {
        throw new NotFoundException({ code: 'NOT_FOUND', message: 'Listing not found.' });
      }
      if (currentBlocks.length > 0) {
        throw new ConflictException({
          code: 'BLOCKED',
          message: 'You have blocked this member. Unblock them before requesting a booking.',
        });
      }
      if (startAt <= new Date()) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'The booking dates are invalid.',
          details: [{ field: 'startAt', message: 'The booking must start in the future.' }],
        });
      }
      if (await this.hasBlockingBookingTx(tx, listingId, startAt, endAt)) {
        throw new ConflictException({
          code: 'BOOKING_CONFLICT',
          message: 'Those dates are already booked for this item.',
        });
      }
      if (await this.hasBlockingBlockTx(tx, listingId, startAt, endAt)) {
        throw new ConflictException({
          code: 'AVAILABILITY_CONFLICT',
          message: 'The owner has blocked those dates.',
        });
      }
      const booking = await tx.booking.create({
        data: {
          listingId,
          ownerId: current.ownerId,
          borrowerId: userId,
          startAt,
          endAt,
          status: 'PENDING',
          requestMessage: dto.requestMessage ?? null,
          // Requested terms: approval compares against these and
          // refuses if material terms changed meanwhile (S3).
          agreementSnapshot: snapshotAgreement(current) as unknown as Prisma.InputJsonValue,
        },
      });
      await tx.bookingEvent.create({
        data: {
          bookingId: booking.id,
          actorId: userId,
          eventType: 'REQUESTED',
          fromStatus: null,
          toStatus: 'PENDING',
          note: dto.requestMessage ?? null,
        },
      });
      // The owner is notified in the same transaction as the
      // request, so the request and its notification never
      // disagree (blueprint §15).
      const requestContext = await this.loadNotificationContext(tx, booking.id);
      await this.notifications.createInTransaction(tx, {
        userId: requestContext.ownerId,
        type: 'BOOKING_REQUESTED',
        title: 'New booking request',
        body: `${requestContext.borrowerName} requested your ${requestContext.listingTitle}.`,
        targetType: 'BOOKING',
        targetId: booking.id,
      });
      if (idempotencyKey !== null) {
        await storeIdempotentResponse(
          tx,
          userId,
          'booking.create',
          idempotencyKey,
          requestHash,
          201,
          {
            bookingId: booking.id,
          },
        );
      }
      // Analytics (Phase 12): request conversion denominator.
      await tx.analyticsEvent.create({
        data: { userId, type: 'booking_requested', listingId },
      });
      return tx.booking.findUniqueOrThrow({
        where: { id: booking.id },
        include: BOOKING_INCLUDE,
      });
    });
    return toBookingDetail(created);
  }

  // -- Decisions ---------------------------------------------------

  async approveBooking(
    userId: string,
    id: string,
    expectedVersion?: number,
  ): Promise<BookingDetailResponse> {
    await this.loadBookingForActor(userId, id, 'approve');
    await this.expireStaleForBooking(id);
    const current = await this.reloadBooking(id);
    if (current.status === 'EXPIRED') {
      throw new ConflictException({
        code: 'BOOKING_EXPIRED',
        message: 'This request has expired because its start date passed.',
      });
    }
    if (current.status !== 'PENDING') {
      throw new ConflictException({
        code: 'BOOKING_STATUS_INVALID',
        message: `A ${current.status.toLowerCase()} booking cannot be approved.`,
      });
    }
    try {
      const approved = await this.prisma.$transaction(async (tx) => {
        // Serialize approvals per listing (and per booking, for a
        // retried approve of the same booking): the second approval
        // waits, then rechecks and finds the overlap instead of
        // racing the exclusion constraint.
        await Promise.resolve(
          tx.$queryRaw`SELECT "id" FROM "listings" WHERE "id" = ${current.listingId}::uuid FOR UPDATE`,
        );
        await Promise.resolve(
          tx.$queryRaw`SELECT "id" FROM "bookings" WHERE "id" = ${id}::uuid FOR UPDATE`,
        );
        const inside = await tx.booking.findUniqueOrThrow({
          where: { id },
          include: { listing: true },
        });
        if (inside.status !== 'PENDING') {
          throw new ConflictException({
            code: 'BOOKING_STATUS_INVALID',
            message: `A ${inside.status.toLowerCase()} booking cannot be approved.`,
          });
        }
        if (expectedVersion !== undefined && inside.version !== expectedVersion) {
          throw new ConflictException({
            code: 'BOOKING_VERSION_CONFLICT',
            message: 'This booking changed since you loaded it. Reload and try again.',
          });
        }
        // Correction (review A1): the listing is re-read under the
        // same row lock as the booking, so a moderation change
        // that lands between the pre-check and this transaction
        // is seen here. Only a PUBLISHED, non-deleted listing can
        // have a request approved. PAUSED, ARCHIVED,
        // UNDER_REVIEW (hidden) and REMOVED listings refuse new
        // approvals; the pending request stays PENDING and expires
        // naturally when its start passes, and confirmed history
        // on the listing is untouched.
        if (inside.listing.status !== 'PUBLISHED' || inside.listing.deletedAt !== null) {
          throw new ConflictException({
            code: 'LISTING_NOT_AVAILABLE',
            message: 'This listing is no longer available, so the request cannot be approved.',
          });
        }
        if (inside.startAt <= new Date()) {
          throw new ConflictException({
            code: 'BOOKING_EXPIRED',
            message: 'This request has expired because its start date passed.',
          });
        }
        const [borrower, owner] = await Promise.all([
          tx.user.findUnique({ where: { id: inside.borrowerId }, select: { status: true } }),
          tx.user.findUnique({ where: { id: inside.ownerId }, select: { status: true } }),
        ]);
        if (borrower?.status !== 'ACTIVE' || owner?.status !== 'ACTIVE') {
          throw new ConflictException({
            code: 'ACCOUNT_NOT_ACTIVE',
            message: 'One of the participants is not active, so this booking cannot be approved.',
          });
        }
        if (
          await this.hasBlockingBookingTx(tx, inside.listingId, inside.startAt, inside.endAt, id)
        ) {
          throw new ConflictException({
            code: 'BOOKING_CONFLICT',
            message: 'Those dates are already booked for this item.',
          });
        }
        if (await this.hasBlockingBlockTx(tx, inside.listingId, inside.startAt, inside.endAt)) {
          throw new ConflictException({
            code: 'AVAILABILITY_CONFLICT',
            message: 'The owner has blocked those dates.',
          });
        }
        const currentTerms = snapshotAgreement(inside.listing);
        const requestedTerms = inside.agreementSnapshot as AgreementSnapshot | null;
        if (requestedTerms !== null && agreementTermsChanged(requestedTerms, currentTerms)) {
          throw new ConflictException({
            code: 'TERMS_CHANGED',
            message:
              'The listing terms changed after this request. The borrower must review the new terms and send a new request before approval.',
          });
        }
        const approvedAt = new Date();
        const updated = await tx.booking.update({
          where: { id },
          data: {
            status: 'APPROVED',
            version: { increment: 1 },
            approvedAt,
            agreementSnapshot: currentTerms as unknown as Prisma.InputJsonValue,
            agreementCapturedAt: approvedAt,
          },
        });
        // Approval creates the handover checklist (blueprint
        // §5.5): the owner marks ready on it, the borrower
        // confirms collection on it. Upsert, so an approval
        // retried after a partial write never duplicates it.
        await tx.handover.upsert({
          where: { bookingId: id },
          update: {},
          create: { bookingId: id },
        });
        await tx.bookingEvent.create({
          data: {
            bookingId: id,
            actorId: userId,
            eventType: 'APPROVED',
            fromStatus: 'PENDING',
            toStatus: 'APPROVED',
            note: null,
          },
        });
        const approveContext = await this.loadNotificationContext(tx, id);
        await this.notifications.createInTransaction(tx, {
          userId: approveContext.borrowerId,
          type: 'BOOKING_APPROVED',
          title: 'Booking approved',
          body: `${approveContext.ownerName} approved your request for ${approveContext.listingTitle}.`,
          targetType: 'BOOKING',
          targetId: id,
        });
        return updated;
      });
      void approved;
      return this.getBookingDetail(userId, id);
    } catch (error) {
      if (
        error instanceof ConflictException ||
        error instanceof ForbiddenException ||
        error instanceof NotFoundException
      ) {
        throw error;
      }
      if (isOverlapRejection(error)) {
        throw new ConflictException({
          code: 'BOOKING_CONFLICT',
          message:
            'Another booking was just approved for those dates. This request is still pending.',
        });
      }
      throw error;
    }
  }

  /**
   * Run one booking transition atomically (correction A2).
   *
   * Every lifecycle action that used to read the booking state,
   * then write by ID alone, raced with itself: two concurrent
   * ready-for-pickup calls both passed the pre-check and both
   * wrote a READY_FOR_PICKUP event. This helper locks the
   * booking row, re-reads the state under the lock, rechecks the
   * actor and the expected prior state, then applies a
   * conditional update that must touch exactly one row — and
   * runs the caller's side effects (handover/return records,
   * events, notifications) in the same transaction. A stale or
   * duplicate attempt finds the wrong state under the lock and
   * fails with no side effects at all.
   */
  private async runTransition(
    userId: string,
    id: string,
    action: BookingAction,
    expectedStatuses: BookingStatus[],
    nextStatus: BookingStatus,
    verb: string,
    extraData: Prisma.BookingUpdateInput,
    apply: (
      tx: Prisma.TransactionClient,
      booking: { id: string; status: BookingStatus; ownerId: string; borrowerId: string },
    ) => Promise<void>,
    expectedVersion?: number,
  ): Promise<BookingDetailResponse> {
    // Actor and existence checks first, so strangers get 404 and
    // the wrong participant gets the action-specific 403 before
    // any state is read (same as before).
    await this.loadBookingForActor(userId, id, action);
    await this.prisma.$transaction(async (tx) => {
      await Promise.resolve(
        tx.$queryRaw`SELECT "id" FROM "bookings" WHERE "id" = ${id}::uuid FOR UPDATE`,
      );
      const inside = await tx.booking.findUniqueOrThrow({ where: { id } });
      if (expectedVersion !== undefined && inside.version !== expectedVersion) {
        throw new ConflictException({
          code: 'BOOKING_VERSION_CONFLICT',
          message: 'This booking changed since you loaded it. Reload and try again.',
        });
      }
      if (!expectedStatuses.includes(inside.status)) {
        throw new ConflictException({
          code: 'BOOKING_STATUS_INVALID',
          message: `A ${inside.status.toLowerCase()} booking cannot be ${verb}.`,
        });
      }
      const actor = allowedActor(action, inside.status);
      const isOwner = inside.ownerId === userId;
      const isBorrower = inside.borrowerId === userId;
      if (
        actor === null ||
        (actor === 'owner' && !isOwner) ||
        (actor === 'borrower' && !isBorrower) ||
        (actor === 'either' && !isOwner && !isBorrower)
      ) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Only a participant can do that.',
        });
      }
      const updated = await tx.booking.updateMany({
        where: { id, status: { in: expectedStatuses } },
        data: { status: nextStatus, version: { increment: 1 }, ...extraData },
      });
      if (updated.count !== 1) {
        throw new ConflictException({
          code: 'BOOKING_STATUS_INVALID',
          message: `A ${inside.status.toLowerCase()} booking cannot be ${verb}.`,
        });
      }
      await apply(tx, inside);
    });
    return this.getBookingDetail(userId, id);
  }

  async rejectBooking(
    userId: string,
    id: string,
    dto: BookingDecisionDto,
  ): Promise<BookingDetailResponse> {
    // Actor first: only the owner can reject, whatever the
    // booking's current state — a wrong-participant attempt
    // gets 403, not the state error.
    await this.loadBookingForActor(userId, id, 'reject');
    await this.expireStaleForBooking(id);
    const current = await this.reloadBooking(id);
    if (current.status === 'EXPIRED') {
      throw new ConflictException({
        code: 'BOOKING_EXPIRED',
        message: 'This request has expired because its start date passed.',
      });
    }
    if (current.status !== 'PENDING') {
      throw new ConflictException({
        code: 'BOOKING_STATUS_INVALID',
        message: `A ${current.status.toLowerCase()} booking cannot be rejected.`,
      });
    }
    return this.runTransition(
      userId,
      id,
      'reject',
      ['PENDING'],
      'REJECTED',
      'rejected',
      {},
      async (tx, booking) => {
        await tx.bookingEvent.create({
          data: {
            bookingId: id,
            actorId: userId,
            eventType: 'REJECTED',
            fromStatus: booking.status,
            toStatus: 'REJECTED',
            note: dto.reason ?? null,
          },
        });
        const rejectContext = await this.loadNotificationContext(tx, id);
        await this.notifications.createInTransaction(tx, {
          userId: rejectContext.borrowerId,
          type: 'BOOKING_REJECTED',
          title: 'Booking rejected',
          body: `${rejectContext.ownerName} declined your request for ${rejectContext.listingTitle}.`,
          targetType: 'BOOKING',
          targetId: id,
        });
      },
      dto.expectedVersion,
    );
  }

  async cancelBooking(
    userId: string,
    id: string,
    dto: BookingDecisionDto,
  ): Promise<BookingDetailResponse> {
    const booking = await this.loadBookingForActor(userId, id, 'cancel');
    const actor = allowedActor('cancel', booking.status);
    if (actor === null) {
      throw new ConflictException({
        code: 'BOOKING_STATUS_INVALID',
        message: `A ${booking.status.toLowerCase()} booking cannot be cancelled.`,
      });
    }
    const isOwner = booking.ownerId === userId;
    const isBorrower = booking.borrowerId === userId;
    if (
      (actor === 'owner' && !isOwner) ||
      (actor === 'borrower' && !isBorrower) ||
      (actor === 'either' && !isOwner && !isBorrower)
    ) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message:
          booking.status === 'PENDING'
            ? 'Only the borrower can cancel a pending request. The owner can reject it instead.'
            : 'Only a participant can cancel this booking.',
      });
    }
    return this.runTransition(
      userId,
      id,
      'cancel',
      ['PENDING', 'APPROVED', 'READY_FOR_PICKUP'],
      'CANCELLED',
      'cancelled',
      { cancelledAt: new Date() },
      async (tx, inside) => {
        await tx.bookingEvent.create({
          data: {
            bookingId: id,
            actorId: userId,
            eventType: 'CANCELLED',
            fromStatus: inside.status,
            toStatus: 'CANCELLED',
            note: dto.reason ?? null,
          },
        });
      },
      dto.expectedVersion,
    );
  }

  // -- Handover and return (Phase 6, blueprint §5.5) -------------

  /** Owner marks an APPROVED booking ready for pickup. Records
   * the owner's confirmation and optional condition notes on
   * the handover checklist created at approval. */
  async readyForPickup(
    userId: string,
    id: string,
    dto: HandoverNotesDto,
  ): Promise<BookingDetailResponse> {
    const booking = await this.loadBookingForActor(userId, id, 'ready-for-pickup');
    await this.requireActiveUser(userId);
    if (booking.status !== 'APPROVED') {
      throw new ConflictException({
        code: 'BOOKING_STATUS_INVALID',
        message: `A ${booking.status.toLowerCase()} booking cannot be marked ready for pickup.`,
      });
    }
    const conditionNotes = dto.conditionNotes ? dto.conditionNotes : null;
    return this.runTransition(
      userId,
      id,
      'ready-for-pickup',
      ['APPROVED'],
      'READY_FOR_PICKUP',
      'marked ready for pickup',
      {},
      async (tx, inside) => {
        await tx.handover.upsert({
          where: { bookingId: id },
          update: { ownerConfirmedAt: new Date(), conditionNotes },
          create: { bookingId: id, ownerConfirmedAt: new Date(), conditionNotes },
        });
        await tx.bookingEvent.create({
          data: {
            bookingId: id,
            actorId: userId,
            eventType: 'READY_FOR_PICKUP',
            fromStatus: inside.status,
            toStatus: 'READY_FOR_PICKUP',
            note: conditionNotes,
          },
        });
      },
    );
  }

  /** Borrower confirms collection. Only then does the booking
   * become ACTIVE (blueprint §5.5). */
  async confirmPickup(
    userId: string,
    id: string,
    dto: HandoverNotesDto,
  ): Promise<BookingDetailResponse> {
    const booking = await this.loadBookingForActor(userId, id, 'confirm-pickup');
    await this.requireActiveUser(userId);
    if (booking.status !== 'READY_FOR_PICKUP') {
      throw new ConflictException({
        code: 'BOOKING_STATUS_INVALID',
        message: `A ${booking.status.toLowerCase()} booking cannot be collected yet.`,
      });
    }
    const note = dto.note ? dto.note : null;
    return this.runTransition(
      userId,
      id,
      'confirm-pickup',
      ['READY_FOR_PICKUP'],
      'ACTIVE',
      'collected yet',
      {},
      async (tx, inside) => {
        await tx.handover.upsert({
          where: { bookingId: id },
          update: { borrowerConfirmedAt: new Date() },
          create: { bookingId: id, borrowerConfirmedAt: new Date() },
        });
        await tx.bookingEvent.create({
          data: {
            bookingId: id,
            actorId: userId,
            eventType: 'COLLECTED',
            fromStatus: inside.status,
            toStatus: 'ACTIVE',
            note,
          },
        });
      },
    );
  }

  /** Borrower requests a return. Creates the ReturnRecord with
   * the borrower's condition notes. */
  async requestReturn(
    userId: string,
    id: string,
    dto: HandoverNotesDto,
  ): Promise<BookingDetailResponse> {
    const booking = await this.loadBookingForActor(userId, id, 'request-return');
    await this.requireActiveUser(userId);
    if (booking.status !== 'ACTIVE') {
      throw new ConflictException({
        code: 'BOOKING_STATUS_INVALID',
        message: `A ${booking.status.toLowerCase()} booking cannot be returned yet.`,
      });
    }
    const conditionNotes = dto.conditionNotes ? dto.conditionNotes : null;
    return this.runTransition(
      userId,
      id,
      'request-return',
      ['ACTIVE'],
      'RETURN_REQUESTED',
      'returned yet',
      {},
      async (tx, inside) => {
        await tx.returnRecord.upsert({
          where: { bookingId: id },
          update: { borrowerRequestedAt: new Date(), conditionNotes },
          create: { bookingId: id, borrowerRequestedAt: new Date(), conditionNotes },
        });
        await tx.bookingEvent.create({
          data: {
            bookingId: id,
            actorId: userId,
            eventType: 'RETURN_REQUESTED',
            fromStatus: inside.status,
            toStatus: 'RETURN_REQUESTED',
            note: conditionNotes,
          },
        });
        const returnContext = await this.loadNotificationContext(tx, id);
        await this.notifications.createInTransaction(tx, {
          userId: returnContext.ownerId,
          type: 'RETURN_REQUESTED',
          title: 'Return requested',
          body: `${returnContext.borrowerName} asked to return ${returnContext.listingTitle}.`,
          targetType: 'BOOKING',
          targetId: id,
        });
      },
    );
  }

  /** Owner inspects and confirms the return. This completes the
   * booking with exactly one COMPLETED event — the seed's
   * 38-event layout; RETURN_CONFIRMED exists only for the
   * legacy 40-event demo data (see seed.ts). */
  async confirmReturn(
    userId: string,
    id: string,
    dto: HandoverNotesDto,
  ): Promise<BookingDetailResponse> {
    const booking = await this.loadBookingForActor(userId, id, 'confirm-return');
    await this.requireActiveUser(userId);
    if (booking.status !== 'RETURN_REQUESTED') {
      throw new ConflictException({
        code: 'BOOKING_STATUS_INVALID',
        message: `A ${booking.status.toLowerCase()} booking cannot be confirmed as returned.`,
      });
    }
    const note = dto.note ? dto.note : null;
    // One immutable return instant for the booking, its durable
    // returnedAt marker and the return record, so the dispute
    // deadline and the date-blocking predicate never disagree.
    const returnedAt = new Date();
    return this.runTransition(
      userId,
      id,
      'confirm-return',
      ['RETURN_REQUESTED'],
      'COMPLETED',
      'confirmed as returned',
      { completedAt: returnedAt, returnedAt },
      async (tx, inside) => {
        await tx.returnRecord.upsert({
          where: { bookingId: id },
          update: { ownerConfirmedAt: returnedAt },
          create: { bookingId: id, ownerConfirmedAt: returnedAt },
        });
        await tx.bookingEvent.create({
          data: {
            bookingId: id,
            actorId: userId,
            eventType: 'COMPLETED',
            fromStatus: inside.status,
            toStatus: 'COMPLETED',
            note,
          },
        });
        const completeContext = await this.loadNotificationContext(tx, id);
        await this.notifications.createInTransaction(tx, {
          userId: completeContext.borrowerId,
          type: 'BOOKING_COMPLETED',
          title: 'Booking completed',
          body: `Your borrowing of ${completeContext.listingTitle} is complete. Please leave a review!`,
          targetType: 'BOOKING',
          targetId: id,
        });
        await this.notifications.createInTransaction(tx, {
          userId: completeContext.ownerId,
          type: 'BOOKING_COMPLETED',
          title: 'Booking completed',
          body: `${completeContext.borrowerName} returned ${completeContext.listingTitle}.`,
          targetType: 'BOOKING',
          targetId: id,
        });
      },
    );
  }

  // -- Disputes (Phase 6, blueprint §5.8) -------------------------

  /** Either participant opens a dispute on a live booking, or
   * on a completed booking within 7 days of the original
   * return. The booking moves to DISPUTED until a moderator
   * resolves it (Phase 8); a live dispute still blocks the
   * listing's dates, while a post-return dispute (returnedAt
   * set) is only a case and never reacquires the old
   * reservation. Opening a dispute is a
   * safety action, so it is allowed even for a non-ACTIVE
   * participant — the dispute itself is what a moderator
   * reviews. A second open dispute on the same booking is a
   * 409; the booking row is locked inside the transaction so
   * two simultaneous opens cannot both succeed. */
  async openDispute(
    userId: string,
    id: string,
    dto: OpenDisputeDto,
  ): Promise<BookingDetailResponse> {
    const booking = await this.loadBookingForActor(userId, id, 'dispute');
    if (!isDisputableBooking(booking)) {
      throw new ConflictException({
        code: 'BOOKING_STATUS_INVALID',
        message: `A ${booking.status.toLowerCase()} booking cannot be disputed.`,
      });
    }
    await this.prisma.$transaction(async (tx) => {
      await Promise.resolve(
        tx.$queryRaw`SELECT "id" FROM "bookings" WHERE "id" = ${id}::uuid FOR UPDATE`,
      );
      const inside = await tx.booking.findUniqueOrThrow({ where: { id } });
      if (!isDisputableBooking(inside)) {
        throw new ConflictException({
          code: 'BOOKING_STATUS_INVALID',
          message: `A ${inside.status.toLowerCase()} booking cannot be disputed.`,
        });
      }
      const open = await tx.dispute.findFirst({
        where: { bookingId: id, status: { in: ['OPEN', 'IN_REVIEW'] } },
      });
      if (open !== null) {
        throw new ConflictException({
          code: 'DISPUTE_ALREADY_OPEN',
          message: 'This booking already has an open dispute.',
        });
      }
      await tx.dispute.create({
        data: {
          bookingId: id,
          openedById: userId,
          reason: dto.reason,
          description: dto.description ?? null,
        },
      });
      await tx.booking.update({ where: { id }, data: { status: 'DISPUTED' } });
      await tx.bookingEvent.create({
        data: {
          bookingId: id,
          actorId: userId,
          eventType: 'DISPUTED',
          fromStatus: inside.status,
          toStatus: 'DISPUTED',
          note: dto.reason,
        },
      });
      const disputeContext = await this.loadNotificationContext(tx, id);
      const openerName =
        disputeContext.ownerId === userId ? disputeContext.ownerName : disputeContext.borrowerName;
      await this.notifications.createInTransaction(tx, {
        userId: disputeContext.borrowerId,
        type: 'DISPUTE_UPDATED',
        title: 'A dispute was opened',
        body: `${openerName} opened a dispute on the ${disputeContext.listingTitle} booking.`,
        targetType: 'BOOKING',
        targetId: id,
      });
      await this.notifications.createInTransaction(tx, {
        userId: disputeContext.ownerId,
        type: 'DISPUTE_UPDATED',
        title: 'A dispute was opened',
        body: `${openerName} opened a dispute on the ${disputeContext.listingTitle} booking.`,
        targetType: 'BOOKING',
        targetId: id,
      });
    });
    return this.getBookingDetail(userId, id);
  }

  // -- Private evidence (Phase 6, blueprint §5.5, §12.4) ----------

  /** Attach a photo as private evidence to a live booking
   * (handover photos, dispute evidence). Validated like a
   * listing image — magic bytes, re-encode, EXIF stripped —
   * but stored under UPLOAD_DIR/evidence/ and served only to
   * participants, never through the public image route. */
  async uploadEvidence(
    userId: string,
    id: string,
    file: UploadedImageFile | undefined,
  ): Promise<EvidenceResponse> {
    const booking = await this.loadBookingForParticipant(userId, id);
    if (!EVIDENCE_STATUSES.includes(booking.status)) {
      throw new ConflictException({
        code: 'BOOKING_STATUS_INVALID',
        message: 'Evidence can only be added while the booking is being handed over or disputed.',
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
      where: { targetType: 'BOOKING', targetId: id },
    });
    if (existingCount >= MAX_EVIDENCE_PER_BOOKING) {
      throw new ConflictException({
        code: 'EVIDENCE_LIMIT_REACHED',
        message: `A booking can have at most ${MAX_EVIDENCE_PER_BOOKING} evidence photos.`,
      });
    }
    // Write the file first; if the row insert then fails (for
    // example a racing upload filled the last slot), the orphan
    // file is removed again so a failed upload leaves nothing.
    const key = await this.storage.saveEvidenceImage(processed);
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        await Promise.resolve(
          tx.$queryRaw`SELECT "id" FROM "bookings" WHERE "id" = ${id}::uuid FOR UPDATE`,
        );
        const countInside = await tx.attachment.count({
          where: { targetType: 'BOOKING', targetId: id },
        });
        if (countInside >= MAX_EVIDENCE_PER_BOOKING) {
          throw new ConflictException({
            code: 'EVIDENCE_LIMIT_REACHED',
            message: `A booking can have at most ${MAX_EVIDENCE_PER_BOOKING} evidence photos.`,
          });
        }
        return tx.attachment.create({
          data: {
            uploaderId: userId,
            targetType: 'BOOKING',
            targetId: id,
            storageKey: key,
            mimeType: processed.mime,
            sizeBytes: processed.buffer.length,
          },
        });
      });
      return {
        id: created.id,
        mimeType: created.mimeType,
        sizeBytes: created.sizeBytes,
        createdAt: created.createdAt.toISOString(),
        url: `/api/v1/bookings/${id}/evidence/${created.id}`,
      };
    } catch (error) {
      await this.storage.deleteEvidenceImage(key);
      throw error;
    }
  }

  /** Resolve an evidence file for download. Participants only:
   * strangers get 404 from loadBookingForParticipant, and an
   * attachment that is not this booking's evidence is null
   * (also 404) — a crafted id can never leak another
   * booking's, or another target type's, file. */
  async getEvidenceFile(
    userId: string,
    bookingId: string,
    attachmentId: string,
  ): Promise<{ path: string; mime: string } | null> {
    await this.loadBookingForParticipant(userId, bookingId);
    const attachment = await this.prisma.attachment.findUnique({
      where: { id: attachmentId },
    });
    if (
      attachment === null ||
      attachment.targetType !== 'BOOKING' ||
      attachment.targetId !== bookingId ||
      attachment.removedAt !== null
    ) {
      return null;
    }
    return this.storage.resolveEvidence(attachment.storageKey);
  }

  async readEvidenceFile(path: string): Promise<Buffer> {
    return this.storage.readImageFile(path);
  }

  /**
   * Controlled correction for a mistaken evidence upload
   * (Phase 12). Only the uploader may remove their own photo,
   * and never while a dispute on the booking is open — case
   * evidence is preserved. Removal is audited, the row is
   * marked removed (never served again) and the file deleted.
   */
  async removeEvidence(
    userId: string,
    bookingId: string,
    attachmentId: string,
    reason: string,
  ): Promise<{ removed: true }> {
    await this.loadBookingForParticipant(userId, bookingId);
    const attachment = await this.prisma.attachment.findUnique({ where: { id: attachmentId } });
    if (
      attachment === null ||
      attachment.targetType !== 'BOOKING' ||
      attachment.targetId !== bookingId ||
      attachment.removedAt !== null
    ) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Evidence not found.' });
    }
    if (attachment.uploaderId !== userId) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Only the member who uploaded this evidence can remove it.',
      });
    }
    const openDispute = await this.prisma.dispute.findFirst({
      where: { bookingId, status: { in: ['OPEN', 'IN_REVIEW'] } },
    });
    if (openDispute !== null) {
      throw new ConflictException({
        code: 'EVIDENCE_HELD',
        message: 'Evidence cannot be removed while a dispute on this booking is open.',
      });
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "bookings" WHERE "id" = ${bookingId}::uuid FOR UPDATE`;
      const disputeNow = await tx.dispute.findFirst({
        where: { bookingId, status: { in: ['OPEN', 'IN_REVIEW'] } },
      });
      if (disputeNow !== null) {
        throw new ConflictException({
          code: 'EVIDENCE_HELD',
          message: 'Evidence cannot be removed while a dispute on this booking is open.',
        });
      }
      const claimed = await tx.attachment.updateMany({
        where: { id: attachmentId, removedAt: null },
        data: { removedAt: new Date(), removedById: userId, removalReason: reason },
      });
      if (claimed.count !== 1) {
        throw new NotFoundException({ code: 'NOT_FOUND', message: 'Evidence not found.' });
      }
      await this.audit.append(tx, {
        actorId: userId,
        action: 'EVIDENCE_REMOVED',
        targetType: 'BOOKING',
        targetId: bookingId,
        metadata: { attachmentId, reason },
      });
    });
    await this.storage.deleteEvidenceImage(attachment.storageKey).catch(() => undefined);
    return { removed: true };
  }

  // -- Expiry ------------------------------------------------------

  /** Expire every PENDING booking whose start has passed (optionally
   * limited to the given ids). One EXPIRED event per booking, actor
   * null (the system). Safe to run twice: expired bookings are not
   * PENDING, so a second run finds nothing. Returns how many were
   * expired. */
  async expireStalePendingBookings(where?: { id?: { in: string[] } }): Promise<number> {
    const now = new Date();
    const stale = await this.prisma.booking.findMany({
      where: { status: 'PENDING', startAt: { lte: now }, ...where },
      select: { id: true },
    });
    if (stale.length === 0) return 0;
    // Correction (review A2): two sweeps racing each other used
    // to expire the same booking twice and write two EXPIRED
    // events. Each row is locked and re-read inside the
    // transaction, and the conditional update must touch exactly
    // one row; only then is the event written. A second sweep
    // finds the booking already EXPIRED and does nothing.
    let expired = 0;
    await this.prisma.$transaction(async (tx) => {
      for (const booking of stale) {
        await Promise.resolve(
          tx.$queryRaw`SELECT "id" FROM "bookings" WHERE "id" = ${booking.id}::uuid FOR UPDATE`,
        );
        const inside = await tx.booking.findUnique({
          where: { id: booking.id },
          select: { status: true, startAt: true },
        });
        if (inside === null || inside.status !== 'PENDING' || inside.startAt > now) continue;
        const updated = await tx.booking.updateMany({
          where: { id: booking.id, status: 'PENDING', startAt: { lte: now } },
          data: { status: 'EXPIRED' },
        });
        if (updated.count !== 1) continue;
        await tx.bookingEvent.create({
          data: {
            bookingId: booking.id,
            actorId: null,
            eventType: 'EXPIRED',
            fromStatus: 'PENDING',
            toStatus: 'EXPIRED',
            note: 'The request expired because its start date passed without a decision.',
          },
        });
        expired += 1;
      }
    });
    return expired;
  }

  // -- Helpers -----------------------------------------------------

  private async expireStaleForBooking(id: string): Promise<void> {
    await this.expireStalePendingBookings({ id: { in: [id] } });
  }

  private async reloadBooking(id: string): Promise<{ status: string; listingId: string }> {
    const booking = await this.prisma.booking.findUnique({
      where: { id },
      select: { status: true, listingId: true },
    });
    if (booking === null) throw new NotFoundException(NOT_FOUND);
    return booking;
  }

  /** Load a booking the caller participates in; strangers get 404
   * so a booking's existence does not leak. */
  private async loadBookingForParticipant(userId: string, id: string) {
    const booking = await this.prisma.booking.findUnique({
      where: { id },
      include: BOOKING_INCLUDE,
    });
    if (booking === null || (booking.ownerId !== userId && booking.borrowerId !== userId)) {
      throw new NotFoundException(NOT_FOUND);
    }
    return booking;
  }

  /** Load a booking for a decision action. Strangers get 404; the
   * wrong participant gets 403 with an action-specific message.
   * The actor check runs before the state check, so the wrong
   * participant gets 403 even when the booking is already in a
   * state that forbids the action. Cancel and dispute accept
   * either participant here; cancel refines the actor by state
   * in cancelBooking. */
  private async loadBookingForActor(userId: string, id: string, action: BookingAction) {
    const booking = await this.prisma.booking.findUnique({
      where: { id },
      include: { listing: { select: { id: true } } },
    });
    if (booking === null) throw new NotFoundException(NOT_FOUND);
    const isOwner = booking.ownerId === userId;
    const isBorrower = booking.borrowerId === userId;
    if (!isOwner && !isBorrower) throw new NotFoundException(NOT_FOUND);
    if ((action === 'approve' || action === 'reject') && !isOwner) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message:
          action === 'approve'
            ? 'Only the owner can approve this booking.'
            : 'Only the owner can reject this booking.',
      });
    }
    if ((action === 'ready-for-pickup' || action === 'confirm-return') && !isOwner) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message:
          action === 'ready-for-pickup'
            ? 'Only the owner can mark this booking ready for pickup.'
            : 'Only the owner can confirm this return.',
      });
    }
    if ((action === 'confirm-pickup' || action === 'request-return') && !isBorrower) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message:
          action === 'confirm-pickup'
            ? 'Only the borrower can confirm pickup of this booking.'
            : 'Only the borrower can request a return for this booking.',
      });
    }
    return booking;
  }

  /** Lifecycle actions need an ACTIVE actor (blueprint §6:
   * suspended users cannot progress a booking). Defense in
   * depth on top of the session guard, mirroring approve. */
  /** Names and title for notification bodies, loaded inside the
   * same transaction as the booking transition. */
  private async loadNotificationContext(
    tx: Prisma.TransactionClient,
    bookingId: string,
  ): Promise<{
    listingTitle: string;
    ownerId: string;
    ownerName: string;
    borrowerId: string;
    borrowerName: string;
  }> {
    const booking = await tx.booking.findUniqueOrThrow({
      where: { id: bookingId },
      include: {
        listing: { select: { title: true } },
        owner: { select: { displayName: true } },
        borrower: { select: { displayName: true } },
      },
    });
    return {
      listingTitle: booking.listing.title,
      ownerId: booking.ownerId,
      ownerName: booking.owner.displayName,
      borrowerId: booking.borrowerId,
      borrowerName: booking.borrower.displayName,
    };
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

  private async hasBlockingBooking(
    listingId: string,
    startAt: Date,
    endAt: Date,
    excludeId?: string,
  ): Promise<boolean> {
    const count = await this.prisma.booking.count({
      where: {
        listingId,
        status: { in: CONFIRMED_BOOKING_STATUSES },
        // A post-return dispute (returnedAt set) is a case, not
        // possession: it never blocks dates again.
        returnedAt: null,
        ...(excludeId !== undefined ? { id: { not: excludeId } } : {}),
        startAt: { lt: endAt },
        endAt: { gt: startAt },
      },
    });
    return count > 0;
  }

  private async hasBlockingBlock(listingId: string, startAt: Date, endAt: Date): Promise<boolean> {
    const count = await this.prisma.availabilityBlock.count({
      where: { listingId, startAt: { lt: endAt }, endAt: { gt: startAt } },
    });
    return count > 0;
  }

  private async hasBlockingBookingTx(
    tx: Prisma.TransactionClient,
    listingId: string,
    startAt: Date,
    endAt: Date,
    excludeId?: string,
  ): Promise<boolean> {
    const count = await tx.booking.count({
      where: {
        listingId,
        status: { in: CONFIRMED_BOOKING_STATUSES },
        // A post-return dispute (returnedAt set) is a case, not
        // possession: it never blocks dates again.
        returnedAt: null,
        ...(excludeId !== undefined ? { id: { not: excludeId } } : {}),
        startAt: { lt: endAt },
        endAt: { gt: startAt },
      },
    });
    return count > 0;
  }

  private async hasBlockingBlockTx(
    tx: Prisma.TransactionClient,
    listingId: string,
    startAt: Date,
    endAt: Date,
  ): Promise<boolean> {
    const count = await tx.availabilityBlock.count({
      where: { listingId, startAt: { lt: endAt }, endAt: { gt: startAt } },
    });
    return count > 0;
  }
}
