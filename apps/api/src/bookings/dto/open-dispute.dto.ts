import { IsNotEmpty, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { trimString } from '../../auth/dto/auth.dto';

/**
 * Open a dispute on a live booking (blueprint §5.8, §11.4).
 * The reason is required so a moderator (Phase 8) can triage
 * it; the description is optional detail. The booking moves to
 * DISPUTED in the same transaction as the Dispute row.
 */
export class OpenDisputeDto {
  @IsString()
  @Transform(({ value }: { value: unknown }) => trimString(value))
  @IsNotEmpty({ message: 'A reason is required to open a dispute.' })
  @MinLength(1)
  @MaxLength(500)
  reason!: string;

  @IsOptional()
  @IsString()
  @Transform(({ value }: { value: unknown }) => trimString(value))
  @MaxLength(2000)
  description?: string;
}
