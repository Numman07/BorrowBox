import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/** One listing photo. The URL serves the re-encoded image. */
export class ListingImageResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: '/api/v1/listings/<slug>/images/<imageId>' })
  url!: string;

  @ApiProperty({ type: String, nullable: true })
  altText!: string | null;

  @ApiProperty({ example: 0 })
  sortOrder!: number;
}

/** The listing owner's public summary. */
export class ListingOwnerSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  displayName!: string;

  @ApiProperty({ type: String, nullable: true })
  approximateArea!: string | null;

  @ApiProperty({ type: String, nullable: true })
  avatarUrl!: string | null;
}

/** The listing's category summary. */
export class ListingCategorySummaryDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  slug!: string;
}

/**
 * Public listing summary: safe for guests, search results and
 * cards. Never contains the private replacement value, the
 * owner's email, or any exact address.
 */
export class ListingSummaryResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty()
  description!: string;

  @ApiProperty({ enum: ['NEW', 'LIKE_NEW', 'GOOD', 'FAIR', 'WORN'] })
  condition!: string;

  @ApiProperty({ enum: ['FREE', 'FEE'] })
  lendingMode!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Optional fee as a decimal string; null for free lending.',
    example: '300',
  })
  optionalFee!: string | null;

  @ApiProperty({ example: 'BDT' })
  feeCurrency!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Optional refundable deposit as a decimal string, informational only; settled off-platform.',
    example: '1000',
  })
  depositAmount!: string | null;

  @ApiProperty({ type: String, nullable: true })
  brand!: string | null;

  @ApiProperty({ type: String, nullable: true })
  model!: string | null;

  @ApiProperty({ type: String, nullable: true })
  includedAccessories!: string | null;

  @ApiProperty({ description: 'Approximate pickup area, never an exact address.' })
  pickupArea!: string;

  @ApiProperty({ type: String, nullable: true })
  rules!: string | null;

  @ApiProperty({
    enum: ['DRAFT', 'PUBLISHED', 'PAUSED', 'ARCHIVED', 'UNDER_REVIEW', 'REMOVED'],
  })
  status!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  publishedAt!: string | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ format: 'date-time' })
  updatedAt!: string;

  @ApiProperty({ type: ListingCategorySummaryDto })
  category!: ListingCategorySummaryDto;

  @ApiProperty({ type: ListingOwnerSummaryDto })
  owner!: ListingOwnerSummaryDto;

  @ApiProperty({ type: [ListingImageResponseDto] })
  images!: ListingImageResponseDto[];
}

/**
 * Listing detail. The two extra fields appear only when the
 * viewer owns the listing.
 */
export class ListingDetailResponseDto extends ListingSummaryResponseDto {
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Owner-only: the private replacement value as a decimal string.',
  })
  replacementValue?: string | null;

  @ApiPropertyOptional({
    description:
      'Owner-only: an approved-or-later booking locks the pickup area, rules, fee, currency and accessories.',
  })
  bookingTermsLocked?: boolean;
}

/** One page of listing search results (or the owner's listings). */
export class PaginatedListingsResponseDto {
  @ApiProperty({ type: [ListingSummaryResponseDto] })
  items!: ListingSummaryResponseDto[];

  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;

  @ApiProperty({ example: 42 })
  total!: number;

  @ApiProperty({ example: 3 })
  totalPages!: number;
}

/** One active category in the public list. */
export class CategoryResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  parentId!: string | null;
}

/** Public category list envelope. */
export class CategoriesResponseDto {
  @ApiProperty({ type: [CategoryResponseDto] })
  categories!: CategoryResponseDto[];
}

/** One owner-set unavailable range on a listing. */
export class AvailabilityBlockResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'date-time' })
  startAt!: string;

  @ApiProperty({ format: 'date-time' })
  endAt!: string;

  @ApiProperty({ type: String, nullable: true })
  reason!: string | null;
}

/** Result of replacing a listing's availability blocks. */
export class AvailabilityBlocksResponseDto {
  @ApiProperty({ type: [AvailabilityBlockResponseDto] })
  blocks!: AvailabilityBlockResponseDto[];
}

/** A blocked range in the public availability view. The reason
 * is present only for the listing owner. */
export class AvailabilityRangeDto {
  @ApiProperty({ format: 'date-time' })
  startAt!: string;

  @ApiProperty({ format: 'date-time' })
  endAt!: string;

  @ApiPropertyOptional({ type: String, description: 'Owner-only.' })
  reason?: string;
}

/** A confirmed booking range (no borrower details). */
export class BookedRangeDto {
  @ApiProperty({ format: 'date-time' })
  startAt!: string;

  @ApiProperty({ format: 'date-time' })
  endAt!: string;
}

/** Public availability for one listing. */
export class AvailabilityResponseDto {
  @ApiProperty({ type: [AvailabilityRangeDto] })
  blocks!: AvailabilityRangeDto[];

  @ApiProperty({ type: [BookedRangeDto] })
  bookedRanges!: BookedRangeDto[];
}
