import { ApiProperty } from '@nestjs/swagger';

/** Counts keyed by status value, e.g. { ACTIVE: 12 }. */
export class StatusCountsDto {
  @ApiProperty({ example: 12 })
  total!: number;

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'integer' },
    example: { ACTIVE: 10, LIMITED: 2 },
  })
  byStatus!: Record<string, number>;
}

/** User counts on the staff dashboard. */
export class DashboardUsersDto extends StatusCountsDto {
  @ApiProperty({ example: 1 })
  moderators!: number;

  @ApiProperty({ example: 1 })
  admins!: number;
}

/** Open/in-review/total counts for reports and disputes. */
export class DashboardQueueDto {
  @ApiProperty({ example: 3 })
  open!: number;

  @ApiProperty({ example: 1 })
  inReview!: number;

  @ApiProperty({ example: 9 })
  total!: number;
}

/** Review counts on the staff dashboard. */
export class DashboardReviewsDto {
  @ApiProperty({ example: 2 })
  pending!: number;

  @ApiProperty({ example: 11 })
  total!: number;
}

/** A recent report on the staff dashboard. */
export class DashboardRecentReportDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  targetType!: string;

  @ApiProperty()
  reason!: string;

  @ApiProperty()
  status!: string;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}

/** A recent dispute on the staff dashboard. */
export class DashboardRecentDisputeDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  bookingId!: string;

  @ApiProperty()
  reason!: string;

  @ApiProperty()
  status!: string;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}

/** Staff dashboard aggregates. */
export class DashboardAnalyticsDto {
  @ApiProperty({ type: Number, nullable: true, example: 0.83 })
  listingConversion!: number | null;

  @ApiProperty({ type: Number, nullable: true, example: 0.75 })
  approvalRate!: number | null;

  @ApiProperty({ type: Number, nullable: true, example: 0.6 })
  completionRate!: number | null;

  @ApiProperty({ type: Number, nullable: true, example: 0.1 })
  cancellationRate!: number | null;

  @ApiProperty({ type: Number, nullable: true, example: 0.05 })
  disputeRate!: number | null;

  @ApiProperty({ type: Number, nullable: true, example: 0.4 })
  repeatUsageRate!: number | null;

  @ApiProperty({ type: Number, nullable: true, example: 5.5 })
  medianTimeToFirstResponseHours!: number | null;

  @ApiProperty({ type: Number, nullable: true, example: 2.25 })
  medianSafetyResponseHours!: number | null;
}
export class DashboardResponseDto {
  @ApiProperty({ type: DashboardUsersDto })
  users!: DashboardUsersDto;

  @ApiProperty({ type: StatusCountsDto })
  listings!: StatusCountsDto;

  @ApiProperty({ type: StatusCountsDto })
  bookings!: StatusCountsDto;

  @ApiProperty({ type: DashboardQueueDto })
  reports!: DashboardQueueDto;

  @ApiProperty({ type: DashboardQueueDto })
  disputes!: DashboardQueueDto;

  @ApiProperty({ type: DashboardReviewsDto })
  reviews!: DashboardReviewsDto;

  @ApiProperty({ type: [DashboardRecentReportDto] })
  recentReports!: DashboardRecentReportDto[];

  @ApiProperty({ type: [DashboardRecentDisputeDto] })
  recentDisputes!: DashboardRecentDisputeDto[];

  @ApiProperty({ type: DashboardAnalyticsDto })
  analytics!: DashboardAnalyticsDto;
}

/** One row in the staff report queue. */
export class AdminReportListItemDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  reporterId!: string;

  @ApiProperty()
  reporterDisplayName!: string;

  @ApiProperty()
  targetType!: string;

  @ApiProperty({ format: 'uuid' })
  targetId!: string;

  @ApiProperty()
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

/** One page of the staff report queue. */
export class PaginatedAdminReportsDto {
  @ApiProperty({ type: [AdminReportListItemDto] })
  items!: AdminReportListItemDto[];

  @ApiProperty({ example: 42 })
  total!: number;

  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;
}

/** Evidence attachment inside a staff case view. */
export class CaseEvidenceDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  uploaderDisplayName!: string;

  @ApiProperty({ example: 'image/jpeg' })
  mimeType!: string;

  @ApiProperty({ example: 123456 })
  sizeBytes!: number;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ description: 'Private delivery URL (reporter/staff only).' })
  url!: string;
}

/**
 * Staff case view for one report, including a summary of the
 * reported target and its evidence. Reading it is audited.
 */
export class ReportCaseResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  reporterId!: string;

  @ApiProperty()
  reporterDisplayName!: string;

  @ApiProperty()
  targetType!: string;

  @ApiProperty({ format: 'uuid' })
  targetId!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Short human summary of the reported target, when it still exists.',
  })
  targetSummary!: string | null;

  @ApiProperty()
  reason!: string;

  @ApiProperty()
  description!: string;

  @ApiProperty({ enum: ['OPEN', 'IN_REVIEW', 'ACTION_TAKEN', 'DISMISSED'] })
  status!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  assignedToId!: string | null;

  @ApiProperty({ type: String, nullable: true })
  assigneeDisplayName!: string | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ format: 'date-time' })
  updatedAt!: string;

  @ApiProperty({ type: [CaseEvidenceDto] })
  evidence!: CaseEvidenceDto[];
}

/** Report update acknowledgement. */
export class ReportUpdateResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: ['OPEN', 'IN_REVIEW', 'ACTION_TAKEN', 'DISMISSED'] })
  status!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  assignedToId!: string | null;
}

/** One row in the staff user list. */
export class AdminUserListItemDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'email' })
  email!: string;

  @ApiProperty()
  displayName!: string;

  @ApiProperty({ enum: ['USER', 'MODERATOR', 'ADMIN'] })
  role!: string;

  @ApiProperty({ enum: ['ACTIVE', 'LIMITED', 'SUSPENDED', 'DELETION_PENDING'] })
  status!: string;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}

/** One page of the staff user list. */
export class PaginatedAdminUsersDto {
  @ApiProperty({ type: [AdminUserListItemDto] })
  items!: AdminUserListItemDto[];

  @ApiProperty({ example: 42 })
  total!: number;

  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;
}

/** User status change acknowledgement. */
export class UserStatusResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: ['ACTIVE', 'LIMITED', 'SUSPENDED', 'DELETION_PENDING'] })
  status!: string;
}

/** User role change acknowledgement. */
export class UserRoleResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: ['USER', 'MODERATOR', 'ADMIN'] })
  role!: string;
}

/** Account warning acknowledgement. */
export class WarnUserResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: true })
  warned!: boolean;
}

/** One row in the staff listing list. */
export class AdminListingListItemDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty({
    enum: ['DRAFT', 'PUBLISHED', 'PAUSED', 'ARCHIVED', 'UNDER_REVIEW', 'REMOVED'],
  })
  status!: string;

  @ApiProperty()
  ownerDisplayName!: string;

  @ApiProperty()
  categoryName!: string;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}

/** One page of the staff listing list. */
export class PaginatedAdminListingsDto {
  @ApiProperty({ type: [AdminListingListItemDto] })
  items!: AdminListingListItemDto[];

  @ApiProperty({ example: 42 })
  total!: number;

  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;
}

/** Listing moderation acknowledgement. */
export class ListingModerationResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({
    enum: ['DRAFT', 'PUBLISHED', 'PAUSED', 'ARCHIVED', 'UNDER_REVIEW', 'REMOVED'],
  })
  status!: string;
}

/** One row in the staff dispute queue. */
export class AdminDisputeListItemDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  bookingId!: string;

  @ApiProperty()
  listingTitle!: string;

  @ApiProperty()
  openedByDisplayName!: string;

  @ApiProperty()
  reason!: string;

  @ApiProperty({ type: String, nullable: true })
  description!: string | null;

  @ApiProperty({ enum: ['OPEN', 'IN_REVIEW', 'RESOLVED'] })
  status!: string;

  @ApiProperty({ type: String, nullable: true })
  resolution!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  resolvedAt!: string | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}

/** One page of the staff dispute queue. */
export class PaginatedAdminDisputesDto {
  @ApiProperty({ type: [AdminDisputeListItemDto] })
  items!: AdminDisputeListItemDto[];

  @ApiProperty({ example: 42 })
  total!: number;

  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;
}

/** The disputed booking's summary inside the case view. */
export class DisputeBookingSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  status!: string;

  @ApiProperty({ format: 'date-time' })
  startAt!: string;

  @ApiProperty({ format: 'date-time' })
  endAt!: string;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}

/** One booking-history entry inside the dispute case view. */
export class DisputeTimelineEventDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  eventType!: string;

  @ApiProperty({ type: String, nullable: true })
  fromStatus!: string | null;

  @ApiProperty({ type: String, nullable: true })
  toStatus!: string | null;

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;

  @ApiProperty({ type: String, nullable: true })
  actorDisplayName!: string | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}

/**
 * Staff case view for one dispute: parties, booking summary,
 * timeline and evidence. Reading it is audited.
 */
export class DisputeCaseResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  bookingId!: string;

  @ApiProperty()
  listingTitle!: string;

  @ApiProperty({ format: 'uuid' })
  ownerId!: string;

  @ApiProperty()
  ownerDisplayName!: string;

  @ApiProperty({ format: 'uuid' })
  borrowerId!: string;

  @ApiProperty()
  borrowerDisplayName!: string;

  @ApiProperty()
  reason!: string;

  @ApiProperty({ type: String, nullable: true })
  description!: string | null;

  @ApiProperty({ enum: ['OPEN', 'IN_REVIEW', 'RESOLVED'] })
  status!: string;

  @ApiProperty({ type: String, nullable: true })
  resolution!: string | null;

  @ApiProperty({ type: String, nullable: true })
  resolutionNote!: string | null;

  @ApiProperty()
  openedByDisplayName!: string;

  @ApiProperty({ type: String, nullable: true })
  resolvedByDisplayName!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  resolvedAt!: string | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: DisputeBookingSummaryDto })
  booking!: DisputeBookingSummaryDto;

  @ApiProperty({ type: [DisputeTimelineEventDto] })
  timeline!: DisputeTimelineEventDto[];

  @ApiProperty({ type: [CaseEvidenceDto] })
  evidence!: CaseEvidenceDto[];
}

/** Dispute resolution acknowledgement. */
export class DisputeResolutionResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: ['OPEN', 'IN_REVIEW', 'RESOLVED'] })
  status!: string;

  @ApiProperty({ type: String, nullable: true })
  resolution!: string | null;
}

/** One row in the pending-review moderation queue. */
export class AdminReviewListItemDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  bookingId!: string;

  @ApiProperty()
  listingTitle!: string;

  @ApiProperty()
  reviewerDisplayName!: string;

  @ApiProperty()
  revieweeDisplayName!: string;

  @ApiProperty({ example: 5 })
  rating!: number;

  @ApiProperty({ type: String, nullable: true })
  comment!: string | null;

  @ApiProperty({ enum: ['PENDING', 'APPROVED', 'REJECTED'] })
  status!: string;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}

/** One page of the pending-review queue. */
export class PaginatedAdminReviewsDto {
  @ApiProperty({ type: [AdminReviewListItemDto] })
  items!: AdminReviewListItemDto[];

  @ApiProperty({ example: 42 })
  total!: number;

  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;
}

/** Review moderation acknowledgement. */
export class ReviewModerationResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: ['PENDING', 'APPROVED', 'REJECTED'] })
  status!: string;
}

/** One category in the staff category list. */
export class AdminCategoryResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty({ example: 7 })
  listingCount!: number;
}

/** Category create/rename acknowledgement. */
export class CategoryAckResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  slug!: string;
}

/** One audit-log row. Audit rows are never updated or deleted. */
export class AdminAuditLogItemDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  actorId!: string | null;

  @ApiProperty({ type: String, nullable: true })
  actorDisplayName!: string | null;

  @ApiProperty({ example: 'REPORT_STATUS' })
  action!: string;

  @ApiProperty()
  targetType!: string;

  @ApiProperty({ format: 'uuid' })
  targetId!: string;

  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    nullable: true,
    description: 'Action-specific details recorded with the audit row.',
  })
  metadataJson!: Record<string, unknown> | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}

/** One page of audit-log rows. */
export class PaginatedAdminAuditLogsDto {
  @ApiProperty({ type: [AdminAuditLogItemDto] })
  items!: AdminAuditLogItemDto[];

  @ApiProperty({ example: 42 })
  total!: number;

  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;
}
