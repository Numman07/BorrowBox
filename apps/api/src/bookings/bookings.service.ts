import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import type { Env } from '../config/env.validation';
import { allowedActor, CONFIRMED_BOOKING_STATUSES, type BookingAction } from './booking-policy';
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
import { detectImageType } from '../storage/image-validation';
import { NotificationsService } from '../notifications/notifications.service';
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

/** States from which either participant may open a dispute
 * (blueprint §5.8). A DISPUTED booking already has an open
 * dispute; terminal bookings are closed. */
const DISPUTABLE_STATUSES: string[] = [
  'APPROVED',
  'READY_FOR_PICKUP',
  'ACTIVE',
  'RETURN_REQUESTED',
];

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
  ) {}

  // -- Reads -------------------------------------------------------

  async listMyBookings(
    userId: string,
    role: 'borrowed' | 'lent',
    status: string | undefined,
    page: number,
    limit: number,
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
          owner: { include: { profile: true } },
          borrower: { include: { profile: true } },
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
      where: { targetType: 'BOOKING', targetId: id },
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
  ): Promise<BookingDetailResponse> {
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
      select: { status: true },
    });
    if (borrower === null || borrower.status !== 'ACTIVE') {
      throw new ConflictException({
        code: 'ACCOUNT_NOT_ACTIVE',
        message: 'Your account is not active, so you cannot request a booking.',
      });
    }
    if (listing.owner.status !== 'ACTIVE') {
      throw new ConflictException({
        code: 'ACCOUNT_NOT_ACTIVE',
        message: 'This listing belongs to an account that is not active.',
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
      const booking = await tx.booking.create({
        data: {
          listingId,
          ownerId: listing.ownerId,
          borrowerId: userId,
          startAt,
          endAt,
          status: 'PENDING',
          requestMessage: dto.requestMessage ?? null,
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
      return tx.booking.findUniqueOrThrow({
        where: { id: booking.id },
        include: BOOKING_INCLUDE,
      });
    });
    return toBookingDetail(created);
  }

  // -- Decisions ---------------------------------------------------

  async approveBooking(userId: string, id: string): Promise<BookingDetailResponse> {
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
        const updated = await tx.booking.update({
          where: { id },
          data: { status: 'APPROVED', approvedAt: new Date() },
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

  async rejectBooking(
    userId: string,
    id: string,
    dto: BookingDecisionDto,
  ): Promise<BookingDetailResponse> {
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
    await this.prisma.$transaction(async (tx) => {
      await tx.booking.update({ where: { id }, data: { status: 'REJECTED' } });
      await tx.bookingEvent.create({
        data: {
          bookingId: id,
          actorId: userId,
          eventType: 'REJECTED',
          fromStatus: 'PENDING',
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
    });
    return this.getBookingDetail(userId, id);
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
    await this.prisma.$transaction(async (tx) => {
      await tx.booking.update({
        where: { id },
        data: { status: 'CANCELLED', cancelledAt: new Date() },
      });
      await tx.bookingEvent.create({
        data: {
          bookingId: id,
          actorId: userId,
          eventType: 'CANCELLED',
          fromStatus: booking.status,
          toStatus: 'CANCELLED',
          note: dto.reason ?? null,
        },
      });
    });
    return this.getBookingDetail(userId, id);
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
    await this.prisma.$transaction(async (tx) => {
      await tx.booking.update({ where: { id }, data: { status: 'READY_FOR_PICKUP' } });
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
          fromStatus: 'APPROVED',
          toStatus: 'READY_FOR_PICKUP',
          note: conditionNotes,
        },
      });
    });
    return this.getBookingDetail(userId, id);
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
    await this.prisma.$transaction(async (tx) => {
      await tx.booking.update({ where: { id }, data: { status: 'ACTIVE' } });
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
          fromStatus: 'READY_FOR_PICKUP',
          toStatus: 'ACTIVE',
          note,
        },
      });
    });
    return this.getBookingDetail(userId, id);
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
    await this.prisma.$transaction(async (tx) => {
      await tx.booking.update({ where: { id }, data: { status: 'RETURN_REQUESTED' } });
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
          fromStatus: 'ACTIVE',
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
    });
    return this.getBookingDetail(userId, id);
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
    await this.prisma.$transaction(async (tx) => {
      await tx.booking.update({
        where: { id },
        data: { status: 'COMPLETED', completedAt: new Date() },
      });
      await tx.returnRecord.upsert({
        where: { bookingId: id },
        update: { ownerConfirmedAt: new Date() },
        create: { bookingId: id, ownerConfirmedAt: new Date() },
      });
      await tx.bookingEvent.create({
        data: {
          bookingId: id,
          actorId: userId,
          eventType: 'COMPLETED',
          fromStatus: 'RETURN_REQUESTED',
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
    });
    return this.getBookingDetail(userId, id);
  }

  // -- Disputes (Phase 6, blueprint §5.8) -------------------------

  /** Either participant opens a dispute on a live booking. The
   * booking moves to DISPUTED and stays blocked until a
   * moderator resolves it (Phase 8). Opening a dispute is a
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
    if (!DISPUTABLE_STATUSES.includes(booking.status)) {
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
      if (!DISPUTABLE_STATUSES.includes(inside.status)) {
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
    file: { buffer: Buffer; size: number } | undefined,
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
      attachment.targetId !== bookingId
    ) {
      return null;
    }
    return this.storage.resolveEvidence(attachment.storageKey);
  }

  async readEvidenceFile(path: string): Promise<Buffer> {
    return this.storage.readImageFile(path);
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
    await this.prisma.$transaction(
      stale.flatMap((booking) => [
        this.prisma.booking.update({
          where: { id: booking.id },
          data: { status: 'EXPIRED' },
        }),
        this.prisma.bookingEvent.create({
          data: {
            bookingId: booking.id,
            actorId: null,
            eventType: 'EXPIRED',
            fromStatus: 'PENDING',
            toStatus: 'EXPIRED',
            note: 'The request expired because its start date passed without a decision.',
          },
        }),
      ]),
    );
    return stale.length;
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
    excludeId: string,
  ): Promise<boolean> {
    const count = await tx.booking.count({
      where: {
        listingId,
        status: { in: CONFIRMED_BOOKING_STATUSES },
        id: { not: excludeId },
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
