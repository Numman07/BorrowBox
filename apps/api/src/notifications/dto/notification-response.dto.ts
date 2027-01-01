import { ApiProperty } from '@nestjs/swagger';

/** One in-app notification. */
export class NotificationResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({
    enum: [
      'BOOKING_REQUESTED',
      'BOOKING_APPROVED',
      'BOOKING_REJECTED',
      'PICKUP_REMINDER',
      'RETURN_REQUESTED',
      'BOOKING_COMPLETED',
      'DISPUTE_UPDATED',
      'ACCOUNT_WARNING',
      'REPORT_UPDATED',
      'MESSAGE_RECEIVED',
      'IDENTITY_VERIFICATION_UPDATED',
    ],
  })
  type!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty()
  body!: string;

  @ApiProperty({ enum: ['USER', 'LISTING', 'BOOKING', 'MESSAGE', 'REVIEW', 'REPORT'] })
  targetType!: string;

  @ApiProperty({ format: 'uuid' })
  targetId!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  readAt!: string | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}

/** One page of notifications with the unread badge count. */
export class NotificationListResponseDto {
  @ApiProperty({ type: [NotificationResponseDto] })
  notifications!: NotificationResponseDto[];

  @ApiProperty({ example: 2 })
  unreadCount!: number;

  @ApiProperty({ example: 42 })
  total!: number;

  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;
}
