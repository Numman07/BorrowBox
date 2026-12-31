import { Transform, Type } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { LendingMode, ListingCondition, ListingStatus } from '../../generated/prisma/client';
import { trimString } from '../../auth/dto/auth.dto';

/**
 * Public listing search (blueprint §5.3, §11.3).
 *
 * - q: full-text search over title + description (PostgreSQL
 *   to_tsquery; the service sanitizes it first).
 * - category: a category slug.
 * - area: substring match on the approximate pickup area.
 * - availableFrom + availableTo: both required together; a
 *   listing matches only when no availability block and no
 *   confirmed booking overlaps the range (half-open [from, to)).
 * - sort: newest (default), updated, or relevance (only with q;
 *   without q it falls back to newest).
 * - Pagination is server-side and bounded: default 20, max 50.
 */
export class SearchListingsDto {
  @IsOptional()
  @IsString()
  @Transform(({ value }) => trimString(value))
  @MinLength(1)
  @MaxLength(100, { message: 'Search text must be at most 100 characters.' })
  q?: string;

  @IsOptional()
  @IsString()
  @Transform(({ value }) => trimString(value))
  @MinLength(1)
  @MaxLength(100)
  category?: string;

  @IsOptional()
  @IsEnum(ListingCondition, { message: 'Condition must be a valid condition.' })
  condition?: ListingCondition;

  @IsOptional()
  @IsEnum(LendingMode, { message: 'Lending mode must be FREE or FEE.' })
  lendingMode?: LendingMode;

  @IsOptional()
  @IsString()
  @Transform(({ value }) => trimString(value))
  @MinLength(1)
  @MaxLength(120)
  area?: string;

  @IsOptional()
  @IsDateString({}, { message: 'Available from must be a valid date.' })
  availableFrom?: string;

  @IsOptional()
  @IsDateString({}, { message: 'Available to must be a valid date.' })
  availableTo?: string;

  @IsOptional()
  @IsIn(['newest', 'updated', 'relevance'], {
    message: 'Sort must be newest, updated or relevance.',
  })
  sort?: 'newest' | 'updated' | 'relevance';

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Page must be a whole number.' })
  @Min(1, { message: 'Page must be at least 1.' })
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Limit must be a whole number.' })
  @Min(1, { message: 'Limit must be at least 1.' })
  @Max(50, { message: 'Limit must be at most 50.' })
  limit?: number;
}

/** The owner's own listings (all statuses except soft-deleted). */
export class MyListingsQueryDto {
  @IsOptional()
  @IsEnum(ListingStatus, { message: 'Status must be a valid listing status.' })
  status?: ListingStatus;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Page must be a whole number.' })
  @Min(1, { message: 'Page must be at least 1.' })
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Limit must be a whole number.' })
  @Min(1, { message: 'Limit must be at least 1.' })
  @Max(50, { message: 'Limit must be at most 50.' })
  limit?: number;
}
