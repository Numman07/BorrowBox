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
import { allowedActor, CONFIRMED_BOOKING_STATUSES } from './booking-policy';
import {
  BOOKING_INCLUDE,
  toBookingDetail,
  toBookingSummary,
  type BookingDetailResponse,
  type BookingSummaryResponse,
} from './booking-serializers';
import type { BookingDecisionDto } from './dto/booking-decision.dto';
import type { CreateBookingDto } from './dto/create-booking.dto';

export interface PaginatedBookings {
  items: BookingSummaryResponse[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

const NOT_FOUND = { code: 'NOT_FOUND', message: 'Booking not found.' };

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
    return toBookingDetail(fresh);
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
   * wrong participant gets 403 with an action-specific message. */
  private async loadBookingForActor(
    userId: string,
    id: string,
    action: 'approve' | 'reject' | 'cancel',
  ) {
    const booking = await this.prisma.booking.findUnique({
      where: { id },
      include: { listing: { select: { id: true } } },
    });
    if (booking === null) throw new NotFoundException(NOT_FOUND);
    const isOwner = booking.ownerId === userId;
    const isBorrower = booking.borrowerId === userId;
    if (!isOwner && !isBorrower) throw new NotFoundException(NOT_FOUND);
    if (action === 'approve' && !isOwner) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Only the owner can approve this booking.',
      });
    }
    if (action === 'reject' && !isOwner) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Only the owner can reject this booking.',
      });
    }
    return booking;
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
