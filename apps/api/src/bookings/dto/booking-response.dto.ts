import { ApiProperty } from '@nestjs/swagger';

/** A booking participant's public summary. */
export class ParticipantSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  displayName!: string;

  @ApiProperty({ type: String, nullable: true })
  approximateArea!: string | null;

  @ApiProperty({ type: String, nullable: true })
  avatarUrl!: string | null;
}

/** A listing photo inside a booking. */
export class BookingImageSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  url!: string;

  @ApiProperty({ type: String, nullable: true })
  altText!: string | null;
}

/** The booked listing's summary. */
export class BookingListingSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Shown read-only in the handover checklist.',
  })
  includedAccessories!: string | null;

  @ApiProperty({ type: [BookingImageSummaryDto] })
  images!: BookingImageSummaryDto[];
}

/** Who performed an event or opened/resolved a dispute. */
export class ActorSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  displayName!: string;
}

/** One entry in the booking's append-only history. */
export class BookingEventResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({
    enum: [
      'REQUESTED',
      'APPROVED',
      'REJECTED',
      'CANCELLED',
      'READY_FOR_PICKUP',
      'COLLECTED',
      'RETURN_REQUESTED',
      'RETURN_CONFIRMED',
      'COMPLETED',
      'DISPUTED',
      'DISPUTE_RESOLVED',
      'EXPIRED',
    ],
  })
  eventType!: string;

  @ApiProperty({ type: String, nullable: true })
  fromStatus!: string | null;

  @ApiProperty({ type: String, nullable: true })
  toStatus!: string | null;

  @ApiProperty({
    type: ActorSummaryDto,
    nullable: true,
    description: 'Null when the actor is the system (e.g. expiry).',
  })
  actor!: ActorSummaryDto | null;

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}

/** Pickup confirmation state; null until approval. */
export class HandoverResponseDto {
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  ownerConfirmedAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  borrowerConfirmedAt!: string | null;

  @ApiProperty({ type: String, nullable: true })
  conditionNotes!: string | null;
}

/** Return confirmation state; null until the borrower asks. */
export class ReturnRecordResponseDto {
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  borrowerRequestedAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  ownerConfirmedAt!: string | null;

  @ApiProperty({ type: String, nullable: true })
  conditionNotes!: string | null;
}

/** A dispute on the booking. */
export class DisputeResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  reason!: string;

  @ApiProperty({ type: String, nullable: true })
  description!: string | null;

  @ApiProperty({ enum: ['OPEN', 'IN_REVIEW', 'RESOLVED'] })
  status!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    enum: [
      'RESOLVED_RETURNED',
      'RESOLVED_COMPENSATION_OFF_PLATFORM',
      'NO_VIOLATION',
      'ACCOUNT_ACTION',
      'UNRESOLVED',
    ],
  })
  resolution!: string | null;

  @ApiProperty({ type: ActorSummaryDto })
  openedBy!: ActorSummaryDto;

  @ApiProperty({ type: ActorSummaryDto, nullable: true })
  resolvedBy!: ActorSummaryDto | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  resolvedAt!: string | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}

/** Private evidence attached to a booking (participants only). */
export class BookingEvidenceResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'image/jpeg' })
  mimeType!: string;

  @ApiProperty({ example: 123456 })
  sizeBytes!: number;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ example: '/api/v1/bookings/<bookingId>/evidence/<attachmentId>' })
  url!: string;
}

/** Booking list entry. */
export class BookingSummaryResponseDto {
  @ApiProperty({ example: 1, minimum: 1 })
  version!: number;

  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ type: BookingListingSummaryDto })
  listing!: BookingListingSummaryDto;

  @ApiProperty({ type: ParticipantSummaryDto })
  owner!: ParticipantSummaryDto;

  @ApiProperty({ type: ParticipantSummaryDto })
  borrower!: ParticipantSummaryDto;

  @ApiProperty({ format: 'date-time' })
  startAt!: string;

  @ApiProperty({ format: 'date-time' })
  endAt!: string;

  @ApiProperty({
    enum: [
      'PENDING',
      'APPROVED',
      'REJECTED',
      'CANCELLED',
      'READY_FOR_PICKUP',
      'ACTIVE',
      'RETURN_REQUESTED',
      'COMPLETED',
      'DISPUTED',
      'EXPIRED',
    ],
  })
  status!: string;

  @ApiProperty({ type: String, nullable: true })
  requestMessage!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  approvedAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  cancelledAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  completedAt!: string | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description:
      'Immutable physical-return time. Null while the item is held; a DISPUTED booking with returnedAt set is a post-return case and does not block dates.',
  })
  returnedAt!: string | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ format: 'date-time' })
  updatedAt!: string;
}

/** Full booking detail for a participant (or staff case view). */
export class BookingDetailResponseDto extends BookingSummaryResponseDto {
  @ApiProperty({ type: [BookingEventResponseDto] })
  events!: BookingEventResponseDto[];

  @ApiProperty({ type: HandoverResponseDto, nullable: true })
  handover!: HandoverResponseDto | null;

  @ApiProperty({ type: ReturnRecordResponseDto, nullable: true })
  returnRecord!: ReturnRecordResponseDto | null;

  @ApiProperty({ type: [DisputeResponseDto] })
  disputes!: DisputeResponseDto[];

  @ApiProperty({ type: [BookingEvidenceResponseDto] })
  evidence!: BookingEvidenceResponseDto[];
}

/** One page of the caller's bookings. */
export class PaginatedBookingsResponseDto {
  @ApiProperty({ type: [BookingSummaryResponseDto] })
  items!: BookingSummaryResponseDto[];

  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;

  @ApiProperty({ example: 42 })
  total!: number;

  @ApiProperty({ example: 3 })
  totalPages!: number;
}
