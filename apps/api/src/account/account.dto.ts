import { ApiProperty } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEmail,
  IsInt,
  IsOptional,
  IsString,
  Length,
  MaxLength,
  Min,
} from 'class-validator';

export class RequestEmailChangeDto {
  @ApiProperty({ example: 'new@example.com' })
  @IsEmail()
  @MaxLength(254)
  newEmail!: string;

  @ApiProperty({ description: 'Current password (reauthentication).' })
  @IsString()
  @Length(1, 200)
  password!: string;
}

export class ConfirmEmailChangeDto {
  @ApiProperty()
  @IsString()
  @Length(10, 200)
  token!: string;
}

export class MfaCodeDto {
  @ApiProperty({
    example: '123456',
    description: 'Six-digit authenticator code or a recovery code.',
  })
  @IsString()
  @Length(6, 32)
  code!: string;
}

export class MfaPasswordDto {
  @ApiProperty({ description: 'Current password (reauthentication).' })
  @IsString()
  @Length(1, 200)
  password!: string;
}

export class UpdateSettingDto {
  @ApiProperty()
  @IsString()
  @MaxLength(4000)
  value!: string;

  @ApiProperty({ description: 'Version the editor saw (optimistic concurrency).' })
  @IsInt()
  @Min(0)
  expectedVersion!: number;

  @ApiProperty()
  @IsString()
  @Length(3, 500)
  reason!: string;
}

export class RestoreSettingDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  version!: number;

  @ApiProperty()
  @IsString()
  @Length(3, 500)
  reason!: string;
}

export class DeletionHoldDto {
  @ApiProperty()
  @IsString()
  @Length(3, 500)
  reason!: string;
}

export class DeletionCompleteDto {
  @ApiProperty()
  @IsString()
  @Length(3, 500)
  reason!: string;

  @ApiProperty({
    required: false,
    description: 'Must be true to execute erasure; omit for dry run.',
  })
  @IsOptional()
  @IsBoolean()
  execute?: boolean;
}

export class NotificationPreferenceDto {
  @ApiProperty()
  @IsBoolean()
  emailEnabled!: boolean;

  @ApiProperty()
  @IsBoolean()
  bookingEmails!: boolean;

  @ApiProperty()
  @IsBoolean()
  messageEmails!: boolean;
}

export class MfaRevokeDto {
  @ApiProperty()
  @IsString()
  @Length(1, 200)
  password!: string;

  @ApiProperty()
  @IsString()
  @Length(6, 32)
  code!: string;
}

export class EmailChangeResponseDto {
  @ApiProperty({ nullable: true })
  pendingEmail!: string | null;

  @ApiProperty({ nullable: true })
  expiresAt!: string | null;
}

export class CancelledResponseDto {
  @ApiProperty()
  cancelled!: boolean;
}

export class MfaStatusResponseDto {
  @ApiProperty()
  configured!: boolean;

  @ApiProperty()
  enrolled!: boolean;

  @ApiProperty()
  confirmed!: boolean;

  @ApiProperty()
  recoveryCodesRemaining!: number;
}

export class MfaEnrollResponseDto {
  @ApiProperty()
  otpauthUri!: string;

  @ApiProperty({ description: 'Base32 TOTP secret, shown once for manual entry.' })
  secret!: string;
}

export class RecoveryCodesResponseDto {
  @ApiProperty({ type: [String], description: 'Shown once; store safely.' })
  recoveryCodes!: string[];
}

export class VerifiedResponseDto {
  @ApiProperty()
  verified!: boolean;
}

export class NotificationPreferenceResponseDto {
  @ApiProperty()
  emailEnabled!: boolean;

  @ApiProperty()
  bookingEmails!: boolean;

  @ApiProperty()
  messageEmails!: boolean;
}

export class PlatformSettingResponseDto {
  @ApiProperty()
  key!: string;

  @ApiProperty()
  label!: string;

  @ApiProperty()
  value!: string;

  @ApiProperty()
  version!: number;

  @ApiProperty({ nullable: true })
  updatedAt!: string | null;

  @ApiProperty({ nullable: true })
  updatedById!: string | null;
}

export class PlatformSettingsListResponseDto {
  @ApiProperty({ type: [PlatformSettingResponseDto] })
  items!: PlatformSettingResponseDto[];
}

export class SettingHistoryEntryDto {
  @ApiProperty()
  version!: number;

  @ApiProperty()
  value!: string;

  @ApiProperty()
  reason!: string;

  @ApiProperty()
  createdAt!: string;
}

export class SettingHistoryResponseDto {
  @ApiProperty({ type: [SettingHistoryEntryDto] })
  items!: SettingHistoryEntryDto[];
}

export class DeletionRequestResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  userId!: string;

  @ApiProperty()
  email!: string;

  @ApiProperty()
  displayName!: string;

  @ApiProperty()
  role!: string;

  @ApiProperty()
  status!: string;

  @ApiProperty({ nullable: true })
  reason!: string | null;

  @ApiProperty({ nullable: true })
  holdReason!: string | null;

  @ApiProperty()
  requestedAt!: string;
}

export class DeletionRequestsListResponseDto {
  @ApiProperty({ type: [DeletionRequestResponseDto] })
  items!: DeletionRequestResponseDto[];
}

export class DeletionActionResponseDto {
  @ApiProperty()
  status!: string;

  @ApiProperty({ required: false })
  alreadyCompleted?: boolean;
}

export class PublicSettingsResponseDto {
  @ApiProperty()
  site_display_name!: string;

  @ApiProperty()
  support_email!: string;

  @ApiProperty()
  support_info!: string;

  @ApiProperty()
  announcement!: string;

  @ApiProperty()
  prohibited_items_policy!: string;
}

export class DeletionPreviewResponseDto {
  @ApiProperty()
  status!: string;

  @ApiProperty({ type: [String] })
  blockers!: string[];

  @ApiProperty({ type: 'object', additionalProperties: { type: 'number' } })
  counts!: Record<string, number>;

  @ApiProperty()
  dryRun!: boolean;
}

export class AuditVerifyResponseDto {
  @ApiProperty()
  total!: number;

  @ApiProperty()
  chained!: number;

  @ApiProperty()
  legacyUnchained!: number;

  @ApiProperty()
  valid!: boolean;

  @ApiProperty({ nullable: true })
  firstBrokenId!: string | null;

  @ApiProperty({ nullable: true })
  headHash!: string | null;
}
