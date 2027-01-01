import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '../generated/prisma/client';
import type { ListingStatus } from '../generated/prisma/client';
import { PrismaService } from '../database/prisma.service';
import type { Env } from '../config/env.validation';
import { StorageService } from '../storage/storage.service';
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
import { buildSearchTerms, buildTsQuery, escapeLikeTerm } from './search-query';
import { generateUniqueSlug, slugifyTitle } from './slug';
import {
  ACTIVE_BOOKING_STATUSES,
  CONFIRMED_BOOKING_STATUSES,
  EDITABLE_STATUSES,
  TERMS_LOCKED_BOOKING_STATUSES,
  allowedFromStatuses,
  canTransition,
  type ListingAction,
} from './listing-policy';
import {
  toListingDetail,
  toListingSummary,
  type ListingDetailResponse,
  type ListingImageResponse,
  type ListingSummaryResponse,
  type ListingWithRelations,
} from './listing-serializers';
import type { CreateListingDto } from './dto/create-listing.dto';
import type { UpdateListingDto } from './dto/update-listing.dto';
import type { MyListingsQueryDto, SearchListingsDto } from './dto/search-listings.dto';
import type { ReplaceAvailabilityBlocksDto } from './dto/availability-blocks.dto';

const LISTING_INCLUDE = {
  category: true,
  owner: {
    include: { profile: true, identityVerification: { select: { status: true } } },
  },
  images: true,
} as const;

export interface PaginatedListings {
  items: ListingSummaryResponse[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface AvailabilityBlockResponse {
  id: string;
  startAt: string;
  endAt: string;
  reason: string | null;
}

export interface AvailabilityResponse {
  blocks: Array<{ startAt: string; endAt: string; reason?: string }>;
  bookedRanges: Array<{ startAt: string; endAt: string }>;
}

/** A listing row plus whether the viewer owns it. */
interface VisibleListing {
  listing: ListingWithRelations;
  isOwner: boolean;
}

/**
 * Listings and discovery (blueprint §5.2, §5.3, §11.3).
 *
 * - Public search uses real PostgreSQL full-text search over
 *   title + description (see the FTS migration and the
 *   fullTextSearchPostgres preview feature).
 * - Only PUBLISHED, non-deleted listings are public. Every other
 *   state is visible to its owner alone; strangers get a 404 so
 *   hidden listings never leak through search or direct access.
 * - Ownership is always checked server-side; there is no
 *   client-sent ownerId. Status changes are explicit actions,
 *   never an arbitrary status value.
 * - Booking terms lock once a booking is approved; deletion is
 *   refused while an active booking exists.
 */
@Injectable()
export class ListingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly storage: StorageService,
  ) {}

  // -- Categories -------------------------------------------------

  async listCategories(): Promise<
    Array<{ id: string; name: string; slug: string; parentId: string | null }>
  > {
    const categories = await this.prisma.category.findMany({
      where: { active: true },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, slug: true, parentId: true },
    });
    return categories;
  }

  // -- Search ------------------------------------------------------

  async searchListings(dto: SearchListingsDto): Promise<PaginatedListings> {
    const page = dto.page ?? 1;
    const limit = dto.limit ?? 20;
    const rawTsQuery = dto.q !== undefined ? buildTsQuery(dto.q) : null;
    // A query with no searchable terms matches nothing — and
    // never reaches to_tsquery, which would throw on it.
    if (dto.q !== undefined && rawTsQuery === null) {
      return { items: [], page, limit, total: 0, totalPages: 0 };
    }
    const tsQuery: string | undefined = rawTsQuery ?? undefined;
    const { from, to } = this.parseAvailabilityRange(dto);
    const sort = dto.sort ?? (tsQuery !== undefined ? 'relevance' : 'newest');

    // Correction (review E): the search predicate and the GIN
    // index must use the same expression. Prisma's `search`
    // filter emitted to_tsvector(concat_ws(' ', description,
    // title)) — a different expression from the index on
    // to_tsvector('english', title || ' ' || description) — so
    // the index never applied. This query uses the index
    // expression verbatim, with ts_rank for relevance ordering.
    // All values are parameters (Prisma.sql), never string
    // interpolation. The query returns IDs only; the rows are
    // then loaded through Prisma with the usual include, so the
    // serializer is unchanged.
    const fts = Prisma.sql`to_tsvector('english', l."title" || ' ' || l."description")`;
    // Live partial search: prefix full-text terms match word
    // beginnings ("key" -> keyboard) and a substring check per
    // term matches inside words ("board" -> keyboard). Every
    // term must match somewhere; all values stay parameters.
    const searchTerms = dto.q !== undefined ? buildSearchTerms(dto.q) : [];
    const substringMatch =
      searchTerms.length === 0
        ? Prisma.sql`FALSE`
        : Prisma.join(
            searchTerms.map((term) => {
              const pattern = `%${escapeLikeTerm(term)}%`;
              return Prisma.sql`(l."title" ILIKE ${pattern} ESCAPE '\\' OR l."description" ILIKE ${pattern} ESCAPE '\\')`;
            }),
            ' AND ',
          );
    const searchPredicate =
      tsQuery === undefined
        ? Prisma.sql`TRUE`
        : Prisma.sql`(${fts} @@ to_tsquery('english', ${tsQuery}) OR (${substringMatch}))`;
    const where = Prisma.sql`
      l."status" = 'PUBLISHED'
      AND l."deleted_at" IS NULL
      AND EXISTS (SELECT 1 FROM "users" ou WHERE ou."id" = l."owner_id"
        AND ou."deleted_at" IS NULL AND ou."status" NOT IN ('SUSPENDED', 'DELETION_PENDING'))
      AND (${searchPredicate})
      AND (${dto.category === undefined ? Prisma.sql`TRUE` : Prisma.sql`c."slug" = ${dto.category}`})
      AND (${dto.condition === undefined ? Prisma.sql`TRUE` : Prisma.sql`l."condition"::text = ${dto.condition}`})
      AND (${dto.lendingMode === undefined ? Prisma.sql`TRUE` : Prisma.sql`l."lending_mode"::text = ${dto.lendingMode}`})
      AND (${dto.area === undefined ? Prisma.sql`TRUE` : Prisma.sql`l."pickup_area" ILIKE ${`%${dto.area.replace(/[\\%_]/g, '\\$&')}%`} ESCAPE '\\'`})
      AND (${
        from === undefined || to === undefined
          ? Prisma.sql`TRUE`
          : Prisma.sql`NOT EXISTS (SELECT 1 FROM "availability_blocks" b WHERE b."listing_id" = l."id" AND b."start_at" < ${to} AND b."end_at" > ${from})`
      })
      AND (${
        from === undefined || to === undefined
          ? Prisma.sql`TRUE`
          : Prisma.sql`NOT EXISTS (SELECT 1 FROM "bookings" bk WHERE bk."listing_id" = l."id" AND bk."status"::text IN (${Prisma.join(CONFIRMED_BOOKING_STATUSES)}) AND bk."returned_at" IS NULL AND bk."start_at" < ${to} AND bk."end_at" > ${from})`
      })
    `;
    const orderBy =
      sort === 'relevance' && tsQuery !== undefined
        ? Prisma.sql`ORDER BY (CASE WHEN l."title" ILIKE ${`%${escapeLikeTerm(searchTerms[0] ?? '')}%`} ESCAPE '\\' THEN 1 ELSE 0 END) DESC, ts_rank(${fts}, to_tsquery('english', ${tsQuery})) DESC, l."created_at" DESC`
        : sort === 'updated'
          ? Prisma.sql`ORDER BY l."updated_at" DESC`
          : Prisma.sql`ORDER BY l."created_at" DESC`;
    const [{ total }] = await this.prisma.$queryRaw<{ total: number }[]>(
      Prisma.sql`SELECT COUNT(*)::int AS total FROM "listings" l LEFT JOIN "categories" c ON c."id" = l."category_id" WHERE ${where}`,
    );
    const idRows = await this.prisma.$queryRaw<{ id: string }[]>(
      Prisma.sql`SELECT l."id" FROM "listings" l LEFT JOIN "categories" c ON c."id" = l."category_id" WHERE ${where} ${orderBy} LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
    );
    const ids = idRows.map((row) => row.id);
    const rows =
      ids.length === 0
        ? []
        : await this.prisma.listing.findMany({
            where: { id: { in: ids } },
            include: LISTING_INCLUDE,
          });
    const byId = new Map(rows.map((row) => [row.id, row]));
    const ordered = ids.map((id) => byId.get(id)).filter((row) => row !== undefined);
    return {
      items: ordered.map((row) => toListingSummary(row)),
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    };
  }

  /** The availability range is a pair or nothing; from < to. */
  private parseAvailabilityRange(dto: SearchListingsDto): { from?: Date; to?: Date } {
    const fromRaw = dto.availableFrom;
    const toRaw = dto.availableTo;
    if (fromRaw === undefined && toRaw === undefined) return {};
    if (fromRaw === undefined || toRaw === undefined) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Available from and available to must be provided together.',
        details: [
          {
            field: 'availableFrom',
            message: 'Available from and available to must be provided together.',
          },
          {
            field: 'availableTo',
            message: 'Available from and available to must be provided together.',
          },
        ],
      });
    }
    const from = new Date(fromRaw);
    const to = new Date(toRaw);
    if (!(from < to)) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Available from must be before available to.',
        details: [
          { field: 'availableFrom', message: 'Available from must be before available to.' },
        ],
      });
    }
    return { from, to };
  }

  // -- Reads -------------------------------------------------------

  /** Public detail by slug. Null when the listing does not exist,
   * is deleted, or is hidden from this viewer. */
  async getListingBySlug(slug: string, viewerId: string | null): Promise<VisibleListing | null> {
    const listing = await this.prisma.listing.findUnique({
      where: { slug },
      include: LISTING_INCLUDE,
    });
    return this.toVisibleListing(listing, viewerId);
  }

  /** Same visibility rule as getListingBySlug, addressed by id
   * (used by the availability route, blueprint §11.3). */
  async getListingById(id: string, viewerId: string | null): Promise<VisibleListing | null> {
    const listing = await this.prisma.listing.findUnique({
      where: { id },
      include: LISTING_INCLUDE,
    });
    return this.toVisibleListing(listing, viewerId);
  }

  private toVisibleListing(
    listing: ListingWithRelations | null,
    viewerId: string | null,
  ): VisibleListing | null {
    if (listing === null || listing.deletedAt !== null) return null;
    const isOwner = viewerId !== null && listing.ownerId === viewerId;
    if (listing.status !== 'PUBLISHED' && !isOwner) return null;
    // Phase 12: suspended/deleted owners' listings are hidden
    // from guests and other members; history stays intact and
    // restoring the account restores visibility.
    if (
      !isOwner &&
      (listing.owner.deletedAt !== null ||
        listing.owner.status === 'SUSPENDED' ||
        listing.owner.status === 'DELETION_PENDING')
    ) {
      return null;
    }
    return { listing, isOwner };
  }

  /** Read an image file resolved by getImageFile. */
  async readImageFile(path: string): Promise<Buffer> {
    return this.storage.readImageFile(path);
  }

  async getListingDetail(
    slug: string,
    viewerId: string | null,
  ): Promise<ListingDetailResponse | null> {
    const visible = await this.getListingBySlug(slug, viewerId);
    if (visible === null) return null;
    if (!visible.isOwner) {
      // First-party analytics: owner views excluded, no IPs.
      await this.prisma.analyticsEvent
        .create({
          data: { userId: viewerId, type: 'listing_view', listingId: visible.listing.id },
        })
        .catch(() => undefined);
    }
    const bookingTermsLocked = visible.isOwner
      ? await this.hasTermsLockedBooking(visible.listing.id)
      : false;
    return toListingDetail(visible.listing, visible.isOwner, bookingTermsLocked);
  }

  async getMyListings(userId: string, dto: MyListingsQueryDto): Promise<PaginatedListings> {
    const page = dto.page ?? 1;
    const limit = dto.limit ?? 20;
    const where: Prisma.ListingWhereInput = {
      ownerId: userId,
      deletedAt: null,
      ...(dto.status !== undefined ? { status: dto.status } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.listing.count({ where }),
      this.prisma.listing.findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
        include: LISTING_INCLUDE,
      }),
    ]);
    const pendingCounts = await this.prisma.booking.groupBy({
      by: ['listingId'],
      where: { listingId: { in: rows.map((row) => row.id) }, status: 'PENDING' },
      _count: { _all: true },
    });
    const pendingByListing = new Map(pendingCounts.map((row) => [row.listingId, row._count._all]));
    return {
      items: rows.map((row) => ({
        ...toListingSummary(row),
        pendingRequestCount: pendingByListing.get(row.id) ?? 0,
      })),
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    };
  }

  // -- Writes ------------------------------------------------------

  async createListing(userId: string, dto: CreateListingDto): Promise<ListingDetailResponse> {
    // Phase 8: LIMITED users can log in and read, but cannot
    // create listings (409 ACCOUNT_NOT_ACTIVE, same as bookings
    // and messages). SUSPENDED users never reach here — the
    // session guard rejects them with 401.
    await this.requireActiveUser(userId);
    await this.assertCategoryAvailable(dto.categoryId);
    const lendingMode = dto.lendingMode ?? 'FREE';
    this.validateFeeRules(lendingMode, dto.optionalFee ?? null);
    const created = await this.createListingWithSlugRetry(userId, dto, lendingMode);
    return toListingDetail(created, true, false);
  }

  /** Create with one retry on a slug race: two owners creating
   * the same title at once can both pass the uniqueness check;
   * the loser gets P2002, regenerates (the winner's slug is now
   * taken, so the next suffix is picked) and tries once more. */
  private async createListingWithSlugRetry(
    userId: string,
    dto: CreateListingDto,
    lendingMode: 'FREE' | 'FEE',
  ): Promise<ListingWithRelations> {
    const buildData = async (): Promise<Prisma.ListingUncheckedCreateInput> => {
      const slug = await generateUniqueSlug(slugifyTitle(dto.title), async (candidate) => {
        const existing = await this.prisma.listing.findUnique({
          where: { slug: candidate },
          select: { id: true },
        });
        return existing !== null;
      });
      return {
        ownerId: userId,
        categoryId: dto.categoryId,
        title: dto.title,
        slug,
        description: dto.description,
        condition: dto.condition,
        lendingMode,
        optionalFee: dto.optionalFee ?? null,
        feeCurrency: dto.feeCurrency ?? 'BDT',
        depositAmount: dto.depositAmount ?? null,
        brand: dto.brand ?? null,
        model: dto.model ?? null,
        replacementValue: dto.replacementValue ?? null,
        includedAccessories: dto.includedAccessories ?? null,
        pickupArea: dto.pickupArea,
        rules: dto.rules ?? null,
        status: 'DRAFT',
      };
    };
    try {
      return await this.prisma.listing.create({
        data: await buildData(),
        include: LISTING_INCLUDE,
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return this.prisma.listing.create({
          data: await buildData(),
          include: LISTING_INCLUDE,
        });
      }
      throw error;
    }
  }

  async updateListing(
    userId: string,
    id: string,
    dto: UpdateListingDto,
  ): Promise<ListingDetailResponse> {
    // Fast-path ownership/privacy check (404/403) before taking
    // the lock; the authoritative validation runs inside the
    // transaction below, on data read under the lock.
    await this.loadListingForOwner(userId, id);
    // Phase 9: a LIMITED owner may read but not write their listings.
    await this.requireActiveUser(userId);
    // Follow-up (review §1): the edit is serialized with booking
    // approval under the same listing row lock, in the same
    // listing-before-booking order approveBooking uses. Current
    // data is read, owner/status/effective changes validated,
    // protected bookings checked and the write performed through
    // this one transaction — a terms check made through the root
    // client before the update left a race in which an approval
    // and a terms edit both succeeded. The fee currency is part
    // of the protected terms: a currency-only edit on an approved
    // paid listing must be refused like an amount change.
    return this.prisma.$transaction(async (tx) => {
      await Promise.resolve(
        tx.$queryRaw`SELECT "id" FROM "listings" WHERE "id" = ${id}::uuid FOR UPDATE`,
      );
      const listing = await tx.listing.findUnique({
        where: { id },
        include: LISTING_INCLUDE,
      });
      if (listing === null || listing.deletedAt !== null || listing.ownerId !== userId) {
        // Deleted (or, defensively, re-owned) between the
        // fast-path check and the lock: the same
        // privacy-preserving 404 as a listing that never
        // existed for this caller.
        throw new NotFoundException({ code: 'NOT_FOUND', message: 'Listing not found.' });
      }
      if (!EDITABLE_STATUSES.includes(listing.status)) {
        throw new ConflictException({
          code: 'LISTING_STATUS_INVALID',
          message: `A ${listing.status.toLowerCase()} listing cannot be edited.`,
        });
      }
      // Locked terms block only actual changes: resubmitting the
      // stored values (what the edit form does for disabled fields)
      // must not reject a title-only save.
      const lockedChanges: string[] = [];
      if (dto.pickupArea !== undefined && dto.pickupArea !== listing.pickupArea) {
        lockedChanges.push('pickupArea');
      }
      if (dto.rules !== undefined && dto.rules !== listing.rules) {
        lockedChanges.push('rules');
      }
      if (
        dto.includedAccessories !== undefined &&
        dto.includedAccessories !== listing.includedAccessories
      ) {
        lockedChanges.push('includedAccessories');
      }
      if (dto.lendingMode !== undefined && dto.lendingMode !== listing.lendingMode) {
        lockedChanges.push('lendingMode');
      }
      if (dto.optionalFee !== undefined) {
        const storedFee = listing.optionalFee === null ? null : Number(listing.optionalFee);
        if (dto.optionalFee !== storedFee) lockedChanges.push('optionalFee');
      }
      if (dto.feeCurrency !== undefined && dto.feeCurrency !== listing.feeCurrency) {
        lockedChanges.push('feeCurrency');
      }
      if (dto.depositAmount !== undefined) {
        const storedDeposit = listing.depositAmount === null ? null : Number(listing.depositAmount);
        if (dto.depositAmount !== storedDeposit) lockedChanges.push('depositAmount');
      }
      if (lockedChanges.length > 0 && (await this.hasTermsLockedBooking(id, tx))) {
        throw new ConflictException({
          code: 'BOOKING_TERMS_LOCKED',
          message:
            'This listing has an approved booking, so its pickup area, rules, fee and included accessories cannot be changed.',
          details: lockedChanges.map((field) => ({
            field,
            message: 'This field is locked by an approved booking.',
          })),
        });
      }
      const lendingMode = dto.lendingMode ?? listing.lendingMode;
      // A free listing must not carry a fee: an explicit fee sent
      // together with FREE is a contradiction (400), while switching
      // FEE -> FREE without a fee clears the stored fee.
      if (dto.lendingMode === 'FREE' && dto.optionalFee !== undefined) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'A free listing must not have a fee.',
          details: [{ field: 'optionalFee', message: 'A free listing must not have a fee.' }],
        });
      }
      const feeCleared = lendingMode === 'FREE' && listing.optionalFee !== null;
      const optionalFee =
        lendingMode === 'FREE'
          ? null
          : dto.optionalFee !== undefined
            ? dto.optionalFee
            : listing.optionalFee === null
              ? null
              : Number(listing.optionalFee);
      this.validateFeeRules(lendingMode, optionalFee);
      if (dto.categoryId !== undefined) {
        await this.assertCategoryAvailable(dto.categoryId, tx);
      }
      const updated = await tx.listing.update({
        where: { id },
        data: {
          ...(dto.title !== undefined ? { title: dto.title } : {}),
          ...(dto.description !== undefined ? { description: dto.description } : {}),
          ...(dto.categoryId !== undefined
            ? { category: { connect: { id: dto.categoryId } } }
            : {}),
          ...(dto.condition !== undefined ? { condition: dto.condition } : {}),
          ...(dto.lendingMode !== undefined ? { lendingMode: dto.lendingMode } : {}),
          ...(dto.optionalFee !== undefined
            ? { optionalFee: dto.optionalFee }
            : feeCleared
              ? { optionalFee: null }
              : {}),
          ...(dto.feeCurrency !== undefined ? { feeCurrency: dto.feeCurrency } : {}),
          ...(dto.depositAmount !== undefined ? { depositAmount: dto.depositAmount } : {}),
          ...(dto.brand !== undefined ? { brand: dto.brand } : {}),
          ...(dto.model !== undefined ? { model: dto.model } : {}),
          ...(dto.replacementValue !== undefined ? { replacementValue: dto.replacementValue } : {}),
          ...(dto.includedAccessories !== undefined
            ? { includedAccessories: dto.includedAccessories }
            : {}),
          ...(dto.pickupArea !== undefined ? { pickupArea: dto.pickupArea } : {}),
          ...(dto.rules !== undefined ? { rules: dto.rules } : {}),
        },
        include: LISTING_INCLUDE,
      });
      const bookingTermsLocked = await this.hasTermsLockedBooking(id, tx);
      return toListingDetail(updated, true, bookingTermsLocked);
    });
  }

  async changeStatus(
    userId: string,
    id: string,
    action: ListingAction,
  ): Promise<ListingDetailResponse> {
    const listing = await this.loadListingForOwner(userId, id);
    // Phase 9: a LIMITED owner may read but not write their listings.
    await this.requireActiveUser(userId);
    if (!canTransition(listing.status, action)) {
      throw new ConflictException({
        code: 'LISTING_STATUS_INVALID',
        message: `Cannot ${action} a ${listing.status.toLowerCase()} listing. Allowed from: ${allowedFromStatuses(action).join(', ').toLowerCase()}.`,
      });
    }
    const next: ListingStatus =
      action === 'publish' ? 'PUBLISHED' : action === 'pause' ? 'PAUSED' : 'ARCHIVED';
    // Correction (review A1): the status change runs under the
    // listing row lock — the same lock approveBooking takes, in
    // the same order — so a pause and an approval serialize
    // instead of racing. The state is re-read under the lock
    // and the update is conditional on the expected prior state.
    const updated = await this.prisma.$transaction(async (tx) => {
      await Promise.resolve(
        tx.$queryRaw`SELECT "id" FROM "listings" WHERE "id" = ${id}::uuid FOR UPDATE`,
      );
      const inside = await tx.listing.findUniqueOrThrow({ where: { id } });
      if (!canTransition(inside.status, action)) {
        throw new ConflictException({
          code: 'LISTING_STATUS_INVALID',
          message: `Cannot ${action} a ${inside.status.toLowerCase()} listing. Allowed from: ${allowedFromStatuses(action).join(', ').toLowerCase()}.`,
        });
      }
      const changed = await tx.listing.updateMany({
        where: { id, status: inside.status },
        data: {
          status: next,
          ...(action === 'publish' ? { publishedAt: new Date() } : {}),
        },
      });
      if (changed.count !== 1) {
        throw new ConflictException({
          code: 'LISTING_STATUS_INVALID',
          message: `Cannot ${action} a ${inside.status.toLowerCase()} listing.`,
        });
      }
      return tx.listing.findUniqueOrThrow({ where: { id }, include: LISTING_INCLUDE });
    });
    const bookingTermsLocked = await this.hasTermsLockedBooking(id);
    return toListingDetail(updated, true, bookingTermsLocked);
  }

  /** Soft delete: status REMOVED + deletedAt. Refused while an
   * active booking exists, so booking history is never orphaned. */
  async deleteListing(userId: string, id: string): Promise<void> {
    await this.loadListingForOwner(userId, id);
    // Phase 9: a LIMITED owner may read but not write their listings.
    await this.requireActiveUser(userId);
    const active = await this.prisma.booking.count({
      where: { listingId: id, status: { in: ACTIVE_BOOKING_STATUSES } },
    });
    if (active > 0) {
      throw new ConflictException({
        code: 'LISTING_HAS_ACTIVE_BOOKING',
        message:
          'This listing has an active booking and cannot be deleted. Archive it instead so the booking history is kept.',
      });
    }
    // Correction (review A1): the active-booking check is
    // re-run under the listing row lock, so a booking approved
    // between the check and the delete cannot be orphaned.
    await this.prisma.$transaction(async (tx) => {
      await Promise.resolve(
        tx.$queryRaw`SELECT "id" FROM "listings" WHERE "id" = ${id}::uuid FOR UPDATE`,
      );
      const activeInside = await tx.booking.count({
        where: { listingId: id, status: { in: ACTIVE_BOOKING_STATUSES } },
      });
      if (activeInside > 0) {
        throw new ConflictException({
          code: 'LISTING_HAS_ACTIVE_BOOKING',
          message:
            'This listing has an active booking and cannot be deleted. Archive it instead so the booking history is kept.',
        });
      }
      await tx.listing.update({
        where: { id },
        data: { status: 'REMOVED', deletedAt: new Date() },
      });
    });
  }

  // -- Images ------------------------------------------------------

  async uploadImage(
    userId: string,
    listingId: string,
    file: UploadedImageFile | undefined,
    altText: string | undefined,
  ): Promise<ListingImageResponse> {
    const listing = await this.loadListingForOwner(userId, listingId);
    // Phase 9: a LIMITED owner may read but not write their listings.
    await this.requireActiveUser(userId);
    if (!EDITABLE_STATUSES.includes(listing.status)) {
      throw new ConflictException({
        code: 'LISTING_STATUS_INVALID',
        message: `Images cannot be changed while the listing is ${listing.status.toLowerCase()}.`,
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
    const maxImages = this.config.get('MAX_IMAGES_PER_LISTING', { infer: true });
    const existingCount = await this.prisma.listingImage.count({ where: { listingId } });
    if (existingCount >= maxImages) {
      throw new ConflictException({
        code: 'IMAGE_LIMIT_REACHED',
        message: `A listing can have at most ${maxImages} images.`,
      });
    }
    // Write the file first; if the row insert then fails (for
    // example a racing upload filled the last slot), the orphan
    // file is removed again so a failed upload leaves nothing.
    const key = await this.storage.saveListingImage(processed);
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        // Serialize uploads for this listing: the row lock makes
        // the count check below see every concurrent upload's
        // row, so two simultaneous uploads cannot both pass it.
        // The parameter binds as text, so cast it to uuid.
        // (Promise.resolve: the transaction client's raw query
        // is typed `any`, which the await-thenable rule rejects.)
        await Promise.resolve(
          tx.$queryRaw`SELECT "id" FROM "listings" WHERE "id" = ${listingId}::uuid FOR UPDATE`,
        );
        const count = await tx.listingImage.count({ where: { listingId } });
        if (count >= maxImages) {
          throw new ConflictException({
            code: 'IMAGE_LIMIT_REACHED',
            message: `A listing can have at most ${maxImages} images.`,
          });
        }
        const last = await tx.listingImage.findFirst({
          where: { listingId },
          orderBy: { sortOrder: 'desc' },
          select: { sortOrder: true },
        });
        return tx.listingImage.create({
          data: {
            listingId,
            storageKey: key,
            altText: altText ?? null,
            sortOrder: (last?.sortOrder ?? -1) + 1,
          },
        });
      });
      return {
        id: created.id,
        url: `/api/v1/listings/${listing.slug}/images/${created.id}`,
        altText: created.altText,
        sortOrder: created.sortOrder,
      };
    } catch (error) {
      await this.storage.deleteListingImage(key);
      throw error;
    }
  }

  async deleteImage(userId: string, listingId: string, imageId: string): Promise<void> {
    const listing = await this.loadListingForOwner(userId, listingId);
    // Phase 9: a LIMITED owner may read but not write their listings.
    await this.requireActiveUser(userId);
    if (!EDITABLE_STATUSES.includes(listing.status)) {
      throw new ConflictException({
        code: 'LISTING_STATUS_INVALID',
        message: `Images cannot be changed while the listing is ${listing.status.toLowerCase()}.`,
      });
    }
    const image = await this.prisma.listingImage.findFirst({
      where: { id: imageId, listingId },
    });
    if (image === null) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Image not found.' });
    }
    await this.prisma.listingImage.delete({ where: { id: image.id } });
    await this.storage.deleteListingImage(image.storageKey);
  }

  /** Resolve an image file for the serving route. Null when the
   * listing or image does not exist, or the viewer may not see it.
   * `published` tells the controller how the bytes may be cached:
   * public images are cacheable, owner-only draft images are not. */
  async getImageFile(
    slug: string,
    imageId: string,
    viewerId: string | null,
  ): Promise<{ path: string; mime: string; published: boolean } | null> {
    const visible = await this.getListingBySlug(slug, viewerId);
    if (visible === null) return null;
    const image = await this.prisma.listingImage.findFirst({
      where: { id: imageId, listingId: visible.listing.id },
    });
    if (image === null) return null;
    const resolved = this.storage.resolveListingImage(image.storageKey);
    if (resolved === null) return null;
    return { ...resolved, published: visible.listing.status === 'PUBLISHED' };
  }

  // -- Availability --------------------------------------------------

  async replaceAvailabilityBlocks(
    userId: string,
    listingId: string,
    dto: ReplaceAvailabilityBlocksDto,
  ): Promise<AvailabilityBlockResponse[]> {
    const listing = await this.loadListingForOwner(userId, listingId);
    // Phase 9: a LIMITED owner may read but not write their listings.
    await this.requireActiveUser(userId);
    if (!EDITABLE_STATUSES.includes(listing.status)) {
      throw new ConflictException({
        code: 'LISTING_STATUS_INVALID',
        message: `Availability cannot be changed while the listing is ${listing.status.toLowerCase()}.`,
      });
    }
    const now = new Date();
    const blocks = dto.blocks
      .map((block) => ({
        startAt: new Date(block.startAt),
        endAt: new Date(block.endAt),
        reason: block.reason ?? null,
      }))
      .sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
    const details: Array<{ field: string; message: string }> = [];
    blocks.forEach((block, i) => {
      if (!(block.startAt < block.endAt)) {
        details.push({
          field: `blocks[${i}].endAt`,
          message: 'Block end must be after its start.',
        });
      }
      if (block.endAt <= now) {
        details.push({
          field: `blocks[${i}].endAt`,
          message: 'Block end must be in the future.',
        });
      }
      if (i > 0 && block.startAt < blocks[i - 1].endAt) {
        details.push({
          field: `blocks[${i}].startAt`,
          message: 'Availability blocks must not overlap each other.',
        });
      }
    });
    if (details.length > 0) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Availability blocks are invalid.',
        details,
      });
    }
    if (blocks.length > 0) {
      const confirmed = await this.prisma.booking.findMany({
        where: {
          listingId,
          status: { in: CONFIRMED_BOOKING_STATUSES },
          returnedAt: null,
          startAt: { lt: blocks[blocks.length - 1].endAt },
          endAt: { gt: blocks[0].startAt },
        },
        select: { startAt: true, endAt: true },
      });
      const clash = confirmed.some((booking) =>
        blocks.some((block) => block.startAt < booking.endAt && block.endAt > booking.startAt),
      );
      if (clash) {
        throw new ConflictException({
          code: 'AVAILABILITY_CONFLICT',
          message: 'An availability block overlaps a confirmed booking.',
        });
      }
    }
    const saved = await this.prisma.$transaction(async (tx) => {
      // Correction (review A1): the overlap read above happens
      // before the write transaction, so an approval could land
      // between the read and the delete/create. The listing row
      // is locked first — the same lock approveBooking takes, in
      // the same order — and the overlap is re-read inside the
      // transaction, so a concurrent approval and a block
      // replacement serialize instead of racing.
      await Promise.resolve(
        tx.$queryRaw`SELECT "id" FROM "listings" WHERE "id" = ${listingId}::uuid FOR UPDATE`,
      );
      if (blocks.length > 0) {
        const clashRows = await tx.booking.findMany({
          where: {
            listingId,
            status: { in: CONFIRMED_BOOKING_STATUSES },
            returnedAt: null,
            startAt: { lt: blocks[blocks.length - 1].endAt },
            endAt: { gt: blocks[0].startAt },
          },
          select: { startAt: true, endAt: true },
        });
        const clashInside = clashRows.some((booking) =>
          blocks.some((block) => block.startAt < booking.endAt && block.endAt > booking.startAt),
        );
        if (clashInside) {
          throw new ConflictException({
            code: 'AVAILABILITY_CONFLICT',
            message: 'An availability block overlaps a confirmed booking.',
          });
        }
      }
      await tx.availabilityBlock.deleteMany({ where: { listingId } });
      await tx.availabilityBlock.createMany({
        data: blocks.map((block) => ({
          listingId,
          startAt: block.startAt,
          endAt: block.endAt,
          reason: block.reason,
          createdById: userId,
        })),
      });
      return tx.availabilityBlock.findMany({
        where: { listingId },
        orderBy: { startAt: 'asc' },
      });
    });
    return saved.map((block) => ({
      id: block.id,
      startAt: block.startAt.toISOString(),
      endAt: block.endAt.toISOString(),
      reason: block.reason,
    }));
  }

  async getAvailability(
    slug: string,
    viewerId: string | null,
  ): Promise<AvailabilityResponse | null> {
    const visible = await this.getListingBySlug(slug, viewerId);
    return this.buildAvailability(visible);
  }

  async getAvailabilityById(
    id: string,
    viewerId: string | null,
  ): Promise<AvailabilityResponse | null> {
    const visible = await this.getListingById(id, viewerId);
    return this.buildAvailability(visible);
  }

  private async buildAvailability(
    visible: VisibleListing | null,
  ): Promise<AvailabilityResponse | null> {
    if (visible === null) return null;
    const [blocks, bookings] = await Promise.all([
      this.prisma.availabilityBlock.findMany({
        where: { listingId: visible.listing.id },
        orderBy: { startAt: 'asc' },
      }),
      this.prisma.booking.findMany({
        where: {
          listingId: visible.listing.id,
          status: { in: CONFIRMED_BOOKING_STATUSES },
          // Post-return disputes do not occupy dates.
          returnedAt: null,
        },
        orderBy: { startAt: 'asc' },
        select: { startAt: true, endAt: true },
      }),
    ]);
    return {
      blocks: blocks.map((block) => ({
        startAt: block.startAt.toISOString(),
        endAt: block.endAt.toISOString(),
        ...(visible.isOwner ? { reason: block.reason ?? undefined } : {}),
      })),
      bookedRanges: bookings.map((booking) => ({
        startAt: booking.startAt.toISOString(),
        endAt: booking.endAt.toISOString(),
      })),
    };
  }

  // -- Helpers -------------------------------------------------------

  private async assertCategoryAvailable(
    categoryId: string,
    client: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    const category = await client.category.findUnique({ where: { id: categoryId } });
    if (category === null || !category.active) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Category is not available.',
        details: [{ field: 'categoryId', message: 'Category is not available.' }],
      });
    }
  }

  private hasTermsLockedBooking(
    listingId: string,
    client: Prisma.TransactionClient = this.prisma,
  ): Promise<boolean> {
    return client.booking
      .count({
        // A post-return dispute no longer locks the terms: the
        // booking is finished and any later approved booking
        // locks them on its own.
        where: { listingId, status: { in: TERMS_LOCKED_BOOKING_STATUSES }, returnedAt: null },
      })
      .then((count) => count > 0);
  }

  /**
   * Load a listing for an owner-only action. Missing or deleted
   * listings are 404. A non-owner gets 403 when the listing is
   * publicly visible (published) and 404 when it is hidden, so
   * hidden listings never leak through an error.
   */
  private async loadListingForOwner(userId: string, id: string): Promise<ListingWithRelations> {
    const listing = await this.prisma.listing.findUnique({
      where: { id },
      include: LISTING_INCLUDE,
    });
    if (listing === null || listing.deletedAt !== null) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Listing not found.' });
    }
    if (listing.ownerId !== userId) {
      if (listing.status === 'PUBLISHED') {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'You can only change your own listings.',
        });
      }
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Listing not found.' });
    }
    return listing;
  }

  /** FEE listings need a fee above 0; FREE listings must not
   * carry one. Violations are field-level validation errors. */
  private async requireActiveUser(userId: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { status: true, emailVerifiedAt: true },
    });
    if (user === null || user.status !== 'ACTIVE') {
      throw new ConflictException({
        code: 'ACCOUNT_NOT_ACTIVE',
        message: 'Your account is not active, so you cannot do that.',
      });
    }
    if (user.emailVerifiedAt === null) {
      throw new ForbiddenException({
        code: 'EMAIL_NOT_VERIFIED',
        message: 'Verify your email address before lending items.',
      });
    }
  }

  private validateFeeRules(lendingMode: string, optionalFee: number | null): void {
    if (lendingMode === 'FREE' && optionalFee !== null && optionalFee !== undefined) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'A free listing must not have a fee.',
        details: [{ field: 'optionalFee', message: 'A free listing must not have a fee.' }],
      });
    }
    if (
      lendingMode === 'FEE' &&
      (optionalFee === null || optionalFee === undefined || optionalFee <= 0)
    ) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'A paid listing needs a fee greater than 0.',
        details: [{ field: 'optionalFee', message: 'A paid listing needs a fee greater than 0.' }],
      });
    }
  }
}
