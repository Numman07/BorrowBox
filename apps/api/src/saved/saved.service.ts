import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { toListingSummary, type ListingSummaryResponse } from '../listings/listing-serializers';

/** The listing shape a saved item carries (same as a search result). */
const SAVED_LISTING_INCLUDE = {
  category: true,
  owner: {
    include: { profile: true, identityVerification: { select: { status: true } } },
  },
  images: true,
} as const;

export interface PaginatedSavedItems {
  items: ListingSummaryResponse[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

/**
 * Saved items (blueprint §7.2).
 *
 * Saving is a private bookmark: only the saver ever sees their
 * own saves. Saving is idempotent (saving twice keeps one row);
 * unsaving is idempotent too (unsaving a listing that was never
 * saved is a no-op). A saved listing that stops being public —
 * paused, archived, removed or under review — silently drops out
 * of the list (the save row stays, so it reappears if the listing
 * is published again); the list never 404s or leaks a hidden
 * listing to its saver.
 */
@Injectable()
export class SavedService {
  constructor(private readonly prisma: PrismaService) {}

  async save(userId: string, listingId: string): Promise<{ saved: boolean; listingId: string }> {
    await this.requireActiveUser(userId);
    const listing = await this.prisma.listing.findUnique({
      where: { id: listingId },
      select: { id: true, status: true, ownerId: true },
    });
    if (listing === null || (listing.status !== 'PUBLISHED' && listing.ownerId !== userId)) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Listing not found.' });
    }
    await this.prisma.savedItem.upsert({
      where: { userId_listingId: { userId, listingId } },
      create: { userId, listingId },
      update: {},
    });
    return { saved: true, listingId };
  }

  async unsave(userId: string, listingId: string): Promise<{ saved: boolean; listingId: string }> {
    await this.prisma.savedItem.deleteMany({ where: { userId, listingId } });
    return { saved: false, listingId };
  }

  async isSaved(userId: string, listingId: string): Promise<{ saved: boolean; listingId: string }> {
    const listing = await this.prisma.listing.findUnique({
      where: { id: listingId },
      select: { id: true },
    });
    if (listing === null) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Listing not found.' });
    }
    const row = await this.prisma.savedItem.findUnique({
      where: { userId_listingId: { userId, listingId } },
      select: { id: true },
    });
    return { saved: row !== null, listingId };
  }

  async listForUser(
    userId: string,
    { page, limit }: { page: number; limit: number },
  ): Promise<PaginatedSavedItems> {
    const total = await this.prisma.savedItem.count({
      where: { userId, listing: { status: 'PUBLISHED' } },
    });
    const rows = await this.prisma.savedItem.findMany({
      where: { userId, listing: { status: 'PUBLISHED' } },
      include: { listing: { include: SAVED_LISTING_INCLUDE } },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return {
      items: rows.map((row) => toListingSummary(row.listing)),
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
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
