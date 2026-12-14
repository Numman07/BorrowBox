import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';

export interface ReviewResponse {
  id: string;
  bookingId: string;
  reviewerId: string;
  reviewerDisplayName: string;
  revieweeId: string;
  rating: number;
  comment: string | null;
  status: string;
  createdAt: string;
}

export interface PublicReviewsResponse {
  userId: string;
  /** Approved reviews received, newest first. */
  reviews: ReviewResponse[];
  /** Number of approved reviews received. */
  reviewCount: number;
  /**
   * Average rating rounded to one decimal, only when at least
   * three approved reviews exist (blueprint §5.7: display an
   * aggregate only when enough reviews exist; never imply a
   * precision the data does not support). Null below that.
   */
  averageRating: number | null;
}

const NOT_FOUND = { code: 'NOT_FOUND', message: 'Booking not found.' };

/** At least this many approved reviews before an average is shown. */
const AGGREGATE_MINIMUM_REVIEWS = 3;

function toReviewResponse(row: {
  id: string;
  bookingId: string;
  reviewerId: string;
  reviewer: { displayName: string };
  revieweeId: string;
  rating: number;
  comment: string | null;
  status: string;
  createdAt: Date;
}): ReviewResponse {
  return {
    id: row.id,
    bookingId: row.bookingId,
    reviewerId: row.reviewerId,
    reviewerDisplayName: row.reviewer.displayName,
    revieweeId: row.revieweeId,
    rating: row.rating,
    comment: row.comment,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Reviews (blueprint §5.7).
 *
 * Only the two participants of a COMPLETED booking can review
 * one another, once each per booking. A stranger gets 404, never
 * a leak that the booking exists. A participant on a booking that
 * is not COMPLETED gets 409. New reviews start PENDING in the
 * moderation queue; only APPROVED reviews are public, and a
 * REJECTED review stays hidden but is retained with its history.
 * Aggregates count APPROVED reviews only.
 */
@Injectable()
export class ReviewsService {
  constructor(private readonly prisma: PrismaService) {}

  async submitReview(
    userId: string,
    bookingId: string,
    dto: { rating: number; comment?: string },
  ): Promise<ReviewResponse> {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      select: {
        id: true,
        status: true,
        ownerId: true,
        borrowerId: true,
      },
    });
    if (booking === null) {
      throw new NotFoundException(NOT_FOUND);
    }
    if (booking.ownerId !== userId && booking.borrowerId !== userId) {
      throw new NotFoundException(NOT_FOUND);
    }
    if (booking.status !== 'COMPLETED') {
      throw new ConflictException({
        code: 'BOOKING_STATUS_INVALID',
        message: `A ${booking.status.toLowerCase()} booking cannot be reviewed yet.`,
      });
    }
    await this.requireActiveUser(userId);
    const revieweeId = booking.ownerId === userId ? booking.borrowerId : booking.ownerId;
    const created = await this.prisma
      .$transaction(async (tx) => {
        const existing = await tx.review.findUnique({
          where: { reviewerId_bookingId: { reviewerId: userId, bookingId } },
        });
        if (existing !== null) {
          throw new ConflictException({
            code: 'REVIEW_ALREADY_EXISTS',
            message: 'You have already reviewed this booking.',
          });
        }
        return tx.review.create({
          data: {
            bookingId,
            reviewerId: userId,
            revieweeId,
            rating: dto.rating,
            comment: dto.comment ?? null,
            status: 'PENDING',
          },
          include: { reviewer: { select: { displayName: true } } },
        });
      })
      .catch((error: unknown) => {
        // Concurrent duplicate: the unique constraint is the
        // real guard; report it the same way as the check above.
        if (
          typeof error === 'object' &&
          error !== null &&
          'code' in error &&
          (error as { code?: unknown }).code === 'P2002'
        ) {
          throw new ConflictException({
            code: 'REVIEW_ALREADY_EXISTS',
            message: 'You have already reviewed this booking.',
          });
        }
        throw error;
      });
    return toReviewResponse(created);
  }

  async listReviewsForUser(userId: string): Promise<PublicReviewsResponse> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true },
    });
    if (user === null) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'User not found.' });
    }
    const rows = await this.prisma.review.findMany({
      where: { revieweeId: userId, status: 'APPROVED' },
      orderBy: { createdAt: 'desc' },
      include: { reviewer: { select: { displayName: true } } },
    });
    const count = rows.length;
    const averageRating =
      count >= AGGREGATE_MINIMUM_REVIEWS
        ? Math.round((rows.reduce((sum, row) => sum + row.rating, 0) / count) * 10) / 10
        : null;
    return {
      userId,
      reviews: rows.map((row) => toReviewResponse(row)),
      reviewCount: count,
      averageRating,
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
}
