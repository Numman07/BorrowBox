import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { trimString } from '../../auth/dto/auth.dto';

/** One blocked date range. Half-open [startAt, endAt), UTC. */
export class AvailabilityBlockInputDto {
  @IsDateString({}, { message: 'Block start must be a valid date.' })
  startAt!: string;

  @IsDateString({}, { message: 'Block end must be a valid date.' })
  endAt!: string;

  @IsOptional()
  @IsString()
  @Transform(({ value }) => trimString(value))
  @MinLength(1)
  @MaxLength(500, { message: 'Block reason must be at most 500 characters.' })
  reason?: string;
}

/**
 * Replace a listing's availability blocks (blueprint §11.3).
 * The whole set is replaced in one transaction. The service
 * additionally rejects blocks that overlap each other or a
 * confirmed booking, and blocks that end in the past.
 */
export class ReplaceAvailabilityBlocksDto {
  @IsArray({ message: 'Blocks must be a list.' })
  @ArrayMaxSize(100, { message: 'At most 100 availability blocks.' })
  @ValidateNested({ each: true })
  @Type(() => AvailabilityBlockInputDto)
  blocks!: AvailabilityBlockInputDto[];
}
