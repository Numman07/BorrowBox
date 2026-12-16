import { IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { Transform } from 'class-transformer';
import { trimString } from '../../auth/dto/auth.dto';

/** Optional reason for rejecting or cancelling a booking. Stored
 * as the BookingEvent note so the other participant can see it. */
export class BookingDecisionDto {
  @IsOptional()
  @IsString()
  @Transform(({ value }: { value: unknown }) => trimString(value))
  @MaxLength(1000)
  reason?: string;

  /** Revision the client saw; competing intents from the same
   * revision cannot both commit (review R2). Optional for
   * existing clients. */
  @IsOptional()
  @IsInt()
  @Min(1)
  expectedVersion?: number;
}
