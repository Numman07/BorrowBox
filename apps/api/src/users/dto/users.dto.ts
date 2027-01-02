import { Transform } from 'class-transformer';
import { IsEnum, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { ContactMethod } from '../../generated/prisma/client';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../../auth/password.service';
import { IsPasswordByteLength } from '../../auth/password-byte-length.validator';
import { IsStrongPassword } from '../../auth/password-strength.validator';
import { trimString } from '../../auth/dto/auth.dto';

export class UpdateProfileDto {
  @IsOptional()
  @IsString()
  @Transform(({ value }) => trimString(value))
  @MinLength(2, { message: 'Display name must be at least 2 characters.' })
  @MaxLength(50, { message: 'Display name must be at most 50 characters.' })
  // The control-character range is the point of this check.
  // eslint-disable-next-line no-control-regex
  @Matches(/^[^\u0000-\u001F\u007F]+$/, {
    message: 'Display name must not contain control characters.',
  })
  displayName?: string;

  /** Short bio, plain text (blueprint §5.1). */
  @IsOptional()
  @IsString()
  @Transform(({ value }) => trimString(value))
  @MaxLength(500, { message: 'Bio must be at most 500 characters.' })
  bio?: string;

  /** Approximate area only — never an exact address (blueprint §12.6). */
  @IsOptional()
  @IsString()
  @Transform(({ value }) => trimString(value))
  @MaxLength(120, { message: 'Area must be at most 120 characters.' })
  approximateArea?: string;

  @IsOptional()
  @IsEnum(ContactMethod, { message: 'Preferred contact must be IN_APP, EMAIL or PHONE.' })
  preferredContact?: ContactMethod;

  @IsOptional()
  @IsString()
  @Transform(({ value }) => trimString(value))
  @MaxLength(64, { message: 'Timezone must be at most 64 characters.' })
  timezone?: string;
}

export class ChangePasswordDto {
  @IsString()
  @MinLength(1, { message: 'Current password is required.' })
  currentPassword!: string;

  @IsString()
  @MinLength(PASSWORD_MIN_LENGTH, {
    message: `Password must be at least ${PASSWORD_MIN_LENGTH} characters.`,
  })
  @MaxLength(PASSWORD_MAX_LENGTH, {
    message: `Password must be at most ${PASSWORD_MAX_LENGTH} characters.`,
  })
  @IsPasswordByteLength()
  @IsStrongPassword()
  newPassword!: string;
}

export class RequestDeletionDto {
  /** Re-authentication for this sensitive change (blueprint §12.1). */
  @IsString()
  @MinLength(1, { message: 'Password is required.' })
  password!: string;

  @IsOptional()
  @IsString()
  @Transform(({ value }) => trimString(value))
  @MaxLength(500, { message: 'Reason must be at most 500 characters.' })
  reason?: string;
}
