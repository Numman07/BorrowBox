import { IsDateString, IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { BookingStatus } from '../../generated/prisma/client';

export class ListBookingsQueryDto {
  @IsEnum(['borrowed', 'lent'])
  role: 'borrowed' | 'lent' = 'borrowed';

  @IsOptional()
  @IsEnum(BookingStatus)
  status?: BookingStatus;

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

  /** Calendar range start (ISO date-time, inclusive). */
  @IsOptional()
  @IsDateString()
  from?: string;

  /** Calendar range end (ISO date-time, exclusive). */
  @IsOptional()
  @IsDateString()
  to?: string;
}
