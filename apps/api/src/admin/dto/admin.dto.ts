import {
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import {
  AccountStatus,
  DisputeResolution,
  ListingStatus,
  ReportStatus,
  ReviewStatus,
  TargetType,
  UserRole,
} from '../../generated/prisma/client';
import { trimString } from '../../auth/dto/auth.dto';

/** Shared pagination + filter query for admin lists. */
export class AdminListQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number = 20;
}

export class ListReportsQueryDto extends AdminListQueryDto {
  @IsOptional()
  @IsEnum(ReportStatus)
  status?: ReportStatus;

  @IsOptional()
  @IsEnum(TargetType)
  targetType?: TargetType;

  @IsOptional()
  @IsUUID('4')
  assignedToId?: string;
}

export class ListUsersQueryDto extends AdminListQueryDto {
  @IsOptional()
  @IsEnum(AccountStatus)
  status?: AccountStatus;

  @IsOptional()
  @IsEnum(UserRole)
  role?: UserRole;

  @IsOptional()
  @IsString()
  @Transform(({ value }: { value: unknown }) => trimString(value))
  @MaxLength(100)
  search?: string;
}

export class ListListingsQueryDto extends AdminListQueryDto {
  @IsOptional()
  @IsEnum(ListingStatus)
  status?: ListingStatus;
}

export class ListDisputesQueryDto extends AdminListQueryDto {
  @IsOptional()
  @IsString()
  @Transform(({ value }: { value: unknown }) => trimString(value))
  @MaxLength(20)
  status?: 'OPEN' | 'IN_REVIEW' | 'RESOLVED';
}

export class ListAuditLogsQueryDto extends AdminListQueryDto {
  @IsOptional()
  @IsUUID('4')
  actorId?: string;

  @IsOptional()
  @IsEnum(TargetType)
  targetType?: TargetType;

  @IsOptional()
  @IsUUID('4')
  targetId?: string;

  @IsOptional()
  @IsString()
  @Transform(({ value }: { value: unknown }) => trimString(value))
  @MaxLength(100)
  action?: string;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}

/**
 * A reason is required for every high-impact admin action
 * (blueprint §5.8). The reason is stored in the audit log and,
 * where the user is notified, in the notification body.
 */
export class ReasonDto {
  @IsString()
  @Transform(({ value }: { value: unknown }) => trimString(value))
  @IsNotEmpty({ message: 'A reason is required for this action.' })
  @MinLength(1)
  @MaxLength(500, { message: 'A reason can be at most 500 characters.' })
  reason!: string;
}

/**
 * Report status changes. A note is required when the report is
 * closed (ACTION_TAKEN or DISMISSED) — enforced in the service,
 * because the note is what records what was done. Moving a
 * report to IN_REVIEW (taking ownership) needs no note.
 */
export class UpdateReportDto {
  @IsEnum(ReportStatus)
  status!: ReportStatus;

  @IsOptional()
  @IsUUID('4')
  assignedToId?: string | null;

  @IsOptional()
  @IsString()
  @Transform(({ value }: { value: unknown }) => trimString(value))
  @MaxLength(2000, { message: 'A note can be at most 2000 characters.' })
  note?: string;
}

export class UpdateUserStatusDto extends ReasonDto {
  @IsEnum(AccountStatus)
  status!: AccountStatus;
}

export class UpdateUserRoleDto extends ReasonDto {
  @IsEnum(UserRole)
  role!: UserRole;
}

export class WarnUserDto extends ReasonDto {}

export class ModerateListingDto extends ReasonDto {
  @IsEnum(['HIDE', 'RESTORE', 'REMOVE'] as const)
  action!: 'HIDE' | 'RESTORE' | 'REMOVE';
}

/**
 * Dispute resolution (correction A3).
 *
 * The moderation finding (resolution) and the booking outcome
 * (bookingOutcome) are separate, explicit choices. Every
 * resolution is terminal: the booking moves to COMPLETED or
 * CANCELLED, never back to a live state. The finding alone
 * determines the outcome for four resolutions; NO_VIOLATION
 * (no violation found) requires the staff member to choose the
 * outcome explicitly. The resolution note is staff-only; the
 * participants see only the generic summary.
 */
export class ResolveDisputeDto {
  @IsEnum(DisputeResolution)
  resolution!: DisputeResolution;

  @IsEnum(['COMPLETED', 'CANCELLED'] as const)
  bookingOutcome!: 'COMPLETED' | 'CANCELLED';

  @IsString()
  @Transform(({ value }: { value: unknown }) => trimString(value))
  @IsNotEmpty({ message: 'A resolution note is required.' })
  @MinLength(1)
  @MaxLength(2000, { message: 'A resolution note can be at most 2000 characters.' })
  resolutionNote!: string;
}

/**
 * Review moderation. A reason is required to hide (REJECT) a
 * review — enforced in the service. Approving needs no reason.
 */
export class ModerateReviewDto {
  @IsEnum(ReviewStatus)
  status!: ReviewStatus;

  @IsOptional()
  @IsString()
  @Transform(({ value }: { value: unknown }) => trimString(value))
  @MaxLength(500, { message: 'A reason can be at most 500 characters.' })
  reason?: string;
}

export class CreateCategoryDto {
  @IsString()
  @Transform(({ value }: { value: unknown }) => trimString(value))
  @IsNotEmpty({ message: 'A name is required.' })
  @MinLength(1)
  @MaxLength(60, { message: 'A category name can be at most 60 characters.' })
  name!: string;

  @IsString()
  @Transform(({ value }: { value: unknown }) => trimString(value))
  @IsNotEmpty({ message: 'A slug is required.' })
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, {
    message: 'A slug uses lowercase letters, digits and single hyphens only.',
  })
  @MaxLength(60)
  slug!: string;
}

export class UpdateCategoryDto {
  @IsString()
  @Transform(({ value }: { value: unknown }) => trimString(value))
  @IsNotEmpty({ message: 'A name is required.' })
  @MinLength(1)
  @MaxLength(60, { message: 'A category name can be at most 60 characters.' })
  name!: string;
}
