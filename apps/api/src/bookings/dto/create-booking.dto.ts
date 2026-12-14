import { Equals, IsDateString, IsOptional, IsString, MaxLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { trimString } from '../../auth/dto/auth.dto';

/** A booking request (blueprint §5.4, §11.4). Dates are ISO
 * strings; the service interprets them as UTC instants and
 * enforces the half-open [startAt, endAt) convention. */
export class CreateBookingDto {
  @IsDateString()
  startAt!: string;

  @IsDateString()
  endAt!: string;

  /** The borrower confirms the listing's pickup rules. Required
   * even when the listing has no rules text: it is the borrower's
   * confirmation of the pickup terms. */
  @Equals(true, { message: 'You must accept the pickup rules to request this item.' })
  acceptPickupRules!: boolean;

  @IsOptional()
  @IsString()
  @Transform(({ value }: { value: unknown }) => trimString(value))
  @MaxLength(1000)
  requestMessage?: string;
}
