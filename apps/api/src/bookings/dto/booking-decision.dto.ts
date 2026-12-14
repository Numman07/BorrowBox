import { IsOptional, IsString, MaxLength } from 'class-validator';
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
}
