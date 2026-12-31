import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { LendingMode, ListingCondition } from '../../generated/prisma/client';
import { trimString } from '../../auth/dto/auth.dto';

/**
 * Update a listing (blueprint §5.2, §11.3). Every field is
 * optional; only provided fields change. Slug, owner and status
 * are never editable here — status changes use the explicit
 * publish/pause/archive endpoints. The service additionally
 * refuses changes to the booking terms (pickupArea, rules,
 * optionalFee, lendingMode, includedAccessories) while an
 * approved-or-later booking exists.
 */
export class UpdateListingDto {
  @IsOptional()
  @IsString()
  @Transform(({ value }) => trimString(value))
  @MinLength(5, { message: 'Title must be at least 5 characters.' })
  @MaxLength(100, { message: 'Title must be at most 100 characters.' })
  // eslint-disable-next-line no-control-regex
  @Matches(/^[^\u0000-\u001F\u007F]+$/, { message: 'Title must not contain control characters.' })
  title?: string;

  @IsOptional()
  @IsString()
  @Transform(({ value }) => trimString(value))
  @MinLength(30, { message: 'Description must be at least 30 characters.' })
  @MaxLength(3000, { message: 'Description must be at most 3000 characters.' })
  description?: string;

  @IsOptional()
  @IsUUID('4', { message: 'Category must be a valid category.' })
  categoryId?: string;

  @IsOptional()
  @IsEnum(ListingCondition, { message: 'Condition must be a valid condition.' })
  condition?: ListingCondition;

  @IsOptional()
  @IsEnum(LendingMode, { message: 'Lending mode must be FREE or FEE.' })
  lendingMode?: LendingMode;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Fee must be a number with at most 2 decimals.' })
  @Min(0, { message: 'Fee must not be negative.' })
  @Max(99999999.99, { message: 'Fee is too large.' })
  optionalFee?: number;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{3}$/, { message: 'Fee currency must be a 3-letter code such as BDT.' })
  feeCurrency?: string;

  @IsOptional()
  @IsNumber(
    { maxDecimalPlaces: 2 },
    { message: 'Deposit must be a number with at most 2 decimals.' },
  )
  @Min(0, { message: 'Deposit must not be negative.' })
  @Max(99999999.99, { message: 'Deposit is too large.' })
  depositAmount?: number;

  @IsOptional()
  @IsString()
  @Transform(({ value }) => trimString(value))
  @MinLength(1)
  @MaxLength(100, { message: 'Brand must be at most 100 characters.' })
  brand?: string;

  @IsOptional()
  @IsString()
  @Transform(({ value }) => trimString(value))
  @MinLength(1)
  @MaxLength(100, { message: 'Model must be at most 100 characters.' })
  model?: string;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Replacement value must be a number.' })
  @Min(0, { message: 'Replacement value must not be negative.' })
  @Max(9999999999.99, { message: 'Replacement value is too large.' })
  replacementValue?: number;

  @IsOptional()
  @IsString()
  @Transform(({ value }) => trimString(value))
  @MinLength(1)
  @MaxLength(2000, { message: 'Included accessories must be at most 2000 characters.' })
  includedAccessories?: string;

  @IsOptional()
  @IsString()
  @Transform(({ value }) => trimString(value))
  @MinLength(1, { message: 'Pickup area is required.' })
  @MaxLength(120, { message: 'Pickup area must be at most 120 characters.' })
  pickupArea?: string;

  @IsOptional()
  @IsString()
  @Transform(({ value }) => trimString(value))
  @MinLength(1)
  @MaxLength(1000, { message: 'Rules must be at most 1000 characters.' })
  rules?: string;
}
