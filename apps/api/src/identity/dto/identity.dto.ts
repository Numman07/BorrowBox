import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

/** Admin decision on an identity submission. Rejection needs a
 * plain reason the member can act on. */
export class ReviewIdentityDto {
  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason?: string;
}
