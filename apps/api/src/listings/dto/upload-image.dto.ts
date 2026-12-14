import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { trimString } from '../../auth/dto/auth.dto';

/** Optional alt text sent with a listing-image upload. */
export class UploadImageDto {
  @IsOptional()
  @IsString()
  @Transform(({ value }) => trimString(value))
  @MinLength(1)
  @MaxLength(200, { message: 'Alt text must be at most 200 characters.' })
  altText?: string;
}
