import { IsEnum, IsIn, IsNotEmpty, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { ReportReason } from '../../generated/prisma/client';
import { trimString } from '../../auth/dto/auth.dto';

/** Targets a report can name (blueprint §5.8). Reports and
 * disputes themselves are not reportable targets. */
export const REPORTABLE_TARGET_TYPES = ['USER', 'LISTING', 'MESSAGE', 'BOOKING', 'REVIEW'] as const;

/**
 * Report a user, listing, message, booking or review
 * (blueprint §5.8, §11.4). The target must exist and be visible
 * to the reporter; the reason is one of the seven report
 * categories; the description explains what happened.
 */
export class CreateReportDto {
  @IsIn(REPORTABLE_TARGET_TYPES, {
    message: 'Target type must be USER, LISTING, MESSAGE, BOOKING or REVIEW.',
  })
  targetType!: (typeof REPORTABLE_TARGET_TYPES)[number];

  @IsUUID('4', { message: 'Target id must be a valid id.' })
  targetId!: string;

  @IsEnum(ReportReason, { message: 'Reason must be a valid report category.' })
  reason!: ReportReason;

  @IsString()
  @Transform(({ value }: { value: unknown }) => trimString(value))
  @IsNotEmpty({ message: 'Please describe what happened.' })
  @MinLength(10, { message: 'Please describe what happened in at least 10 characters.' })
  @MaxLength(2000, { message: 'A description can be at most 2000 characters.' })
  description!: string;
}
