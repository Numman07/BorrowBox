import { Transform } from 'class-transformer';
import {
  Equals,
  IsBoolean,
  IsEmail,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../password.service';
import { IsPasswordByteLength } from '../password-byte-length.validator';
import { IsStrongPassword } from '../password-strength.validator';

/** Normalize an email: trim and lowercase (blueprint §12.3, §13). */
export const normalizeEmail = (value: unknown): unknown =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

/** Trim surrounding whitespace from a string field. */
export const trimString = (value: unknown): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class RegisterDto {
  @IsString()
  @Transform(({ value }) => trimString(value))
  @MinLength(2, { message: 'Display name must be at least 2 characters.' })
  @MaxLength(50, { message: 'Display name must be at most 50 characters.' })
  // The control-character range is the point of this check.
  // eslint-disable-next-line no-control-regex
  @Matches(/^[^\u0000-\u001F\u007F]+$/, {
    message: 'Display name must not contain control characters.',
  })
  displayName!: string;

  @IsEmail({}, { message: 'Please enter a valid email address.' })
  @MaxLength(254, { message: 'Email must be at most 254 characters.' })
  @Transform(({ value }) => normalizeEmail(value))
  email!: string;

  @IsString()
  @MinLength(PASSWORD_MIN_LENGTH, {
    message: `Password must be at least ${PASSWORD_MIN_LENGTH} characters.`,
  })
  @MaxLength(PASSWORD_MAX_LENGTH, {
    message: `Password must be at most ${PASSWORD_MAX_LENGTH} characters.`,
  })
  @IsPasswordByteLength()
  @IsStrongPassword()
  password!: string;

  /** Terms and Privacy Policy acceptance (blueprint §5.1). */
  @IsBoolean({ message: 'You must accept the Terms and Privacy Policy.' })
  @Equals(true, { message: 'You must accept the Terms and Privacy Policy.' })
  acceptTerms!: boolean;
}

export class LoginDto {
  @IsEmail({}, { message: 'Please enter a valid email address.' })
  @MaxLength(254, { message: 'Email must be at most 254 characters.' })
  @Transform(({ value }) => normalizeEmail(value))
  email!: string;

  @IsString()
  @MaxLength(PASSWORD_MAX_LENGTH)
  password!: string;
}

export class ForgotPasswordDto {
  @IsEmail({}, { message: 'Please enter a valid email address.' })
  @MaxLength(254, { message: 'Email must be at most 254 characters.' })
  @Transform(({ value }) => normalizeEmail(value))
  email!: string;
}

export class ResetPasswordDto {
  @IsString()
  @MinLength(1, { message: 'Reset token is required.' })
  token!: string;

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

export class VerifyEmailDto {
  @IsString()
  @MinLength(1, { message: 'Verification token is required.' })
  token!: string;
}
