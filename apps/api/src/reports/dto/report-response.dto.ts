import { ApiProperty } from '@nestjs/swagger';

/** A report as returned to its reporter. */
export class ReportResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  reporterId!: string;

  @ApiProperty({ enum: ['USER', 'LISTING', 'BOOKING', 'MESSAGE', 'REVIEW', 'REPORT'] })
  targetType!: string;

  @ApiProperty({ format: 'uuid' })
  targetId!: string;

  @ApiProperty({
    enum: [
      'SCAM_SUSPICION',
      'UNSAFE_ITEM',
      'INACCURATE_LISTING',
      'HARASSMENT',
      'PROHIBITED_ITEM',
      'SUSPICIOUS_BEHAVIOUR',
      'OTHER',
    ],
  })
  reason!: string;

  @ApiProperty()
  description!: string;

  @ApiProperty({ enum: ['OPEN', 'IN_REVIEW', 'ACTION_TAKEN', 'DISMISSED'] })
  status!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  assignedToId!: string | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ format: 'date-time' })
  updatedAt!: string;
}

/** Private evidence attached to a report (reporter + staff). */
export class ReportEvidenceResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: ['USER', 'LISTING', 'BOOKING', 'MESSAGE', 'REVIEW', 'REPORT'] })
  targetType!: string;

  @ApiProperty({ format: 'uuid' })
  targetId!: string;

  @ApiProperty({ example: 'image/jpeg' })
  mime!: string;

  @ApiProperty({ example: 123456 })
  sizeBytes!: number;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}
