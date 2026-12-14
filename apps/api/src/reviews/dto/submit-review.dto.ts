import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { Transform } from 'class-transformer';
import { trimString } from '../../auth/dto/auth.dto';

/**
 * Submit a review for a completed booking (blueprint §5.7).
 * Integer rating 1–5; optional comment, at most 2000 characters
 * after trimming. The reviewee is the other booking participant
 * by construction — a reviewer can never review themself.
 */
export class SubmitReviewDto {
  @IsInt({ message: 'Rating must be a whole number from 1 to 5.' })
  @Min(1, { message: 'Rating must be at least 1.' })
  @Max(5, { message: 'Rating must be at most 5.' })
  rating!: number;

  @IsOptional()
  @IsString()
  @Transform(({ value }: { value: unknown }) => trimString(value))
  @MaxLength(2000, { message: 'A comment can be at most 2000 characters.' })
  comment?: string;
}
