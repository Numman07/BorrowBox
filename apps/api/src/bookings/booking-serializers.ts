import type { Prisma } from '../generated/prisma/client';
import type { AgreementSnapshot } from './agreement';

export const BOOKING_INCLUDE = {
  listing: { include: { images: true } },
  owner: { include: { profile: true, identityVerification: { select: { status: true } } } },
  borrower: { include: { profile: true, identityVerification: { select: { status: true } } } },
  events: { include: { actor: true }, orderBy: { createdAt: 'asc' } },
  handover: true,
  returnRecord: true,
  disputes: {
    include: { openedBy: true, resolvedBy: true },
    orderBy: { createdAt: 'asc' },
  },
} as const;

export type BookingWithRelations = Prisma.BookingGetPayload<{
  include: typeof BOOKING_INCLUDE;
}>;

export type BookingListItem = Prisma.BookingGetPayload<{
  include: {
    listing: { include: { images: true } };
    owner: { include: { profile: true; identityVerification: { select: { status: true } } } };
    borrower: {
      include: { profile: true; identityVerification: { select: { status: true } } };
    };
  };
}>;

export interface ParticipantSummary {
  id: string;
  displayName: string;
  approximateArea: string | null;
  avatarUrl: string | null;
  idVerified: boolean;
}

export interface BookingImageSummary {
  id: string;
  url: string;
  altText: string | null;
}

export interface BookingEventResponse {
  id: string;
  eventType: string;
  fromStatus: string | null;
  toStatus: string | null;
  /** Null when the actor is the system (e.g. expiry). */
  actor: { id: string; displayName: string } | null;
  note: string | null;
  createdAt: string;
}

export interface HandoverResponse {
  ownerConfirmedAt: string | null;
  borrowerConfirmedAt: string | null;
  conditionNotes: string | null;
}

export interface ReturnRecordResponse {
  borrowerRequestedAt: string | null;
  ownerConfirmedAt: string | null;
  conditionNotes: string | null;
}

export interface DisputeResponse {
  id: string;
  reason: string;
  description: string | null;
  status: string;
  resolution: string | null;
  openedBy: { id: string; displayName: string };
  resolvedBy: { id: string; displayName: string } | null;
  resolvedAt: string | null;
  createdAt: string;
}

export interface EvidenceResponse {
  id: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
  url: string;
}

export interface BookingSummaryResponse {
  id: string;
  listing: {
    id: string;
    slug: string;
    title: string;
    /** Included accessories, shown read-only in the handover
     * checklist (blueprint §5.5). Never a price or location. */
    includedAccessories: string | null;
    images: BookingImageSummary[];
  };
  owner: ParticipantSummary;
  borrower: ParticipantSummary;
  startAt: string;
  endAt: string;
  status: string;
  version: number;
  requestMessage: string | null;
  approvedAt: string | null;
  cancelledAt: string | null;
  completedAt: string | null;
  /** Immutable physical-return time; null while the item is held. */
  returnedAt: string | null;
  /** Agreed terms snapshot (requested terms until approval,
   * then the durable agreement). Null for legacy bookings. */
  agreement: AgreementSnapshot | null;
  agreementCapturedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BookingDetailResponse extends BookingSummaryResponse {
  events: BookingEventResponse[];
  /** Null until approval creates the handover checklist. */
  handover: HandoverResponse | null;
  /** Null until the borrower requests a return. */
  returnRecord: ReturnRecordResponse | null;
  disputes: DisputeResponse[];
  /** Private evidence attached to this booking (targetType
   * BOOKING). Participants only; never on the list view. */
  evidence: EvidenceResponse[];
}

function toParticipant(user: {
  id: string;
  displayName: string;
  profile: { approximateArea: string | null; avatarKey: string | null } | null;
  identityVerification?: { status: string } | null;
}): ParticipantSummary {
  return {
    id: user.id,
    displayName: user.displayName,
    approximateArea: user.profile?.approximateArea ?? null,
    avatarUrl:
      user.profile?.avatarKey !== null && user.profile?.avatarKey !== undefined
        ? `/api/v1/users/${user.id}/avatar`
        : null,
    idVerified: user.identityVerification?.status === 'APPROVED',
  };
}

function toBookingImages(
  listing: BookingWithRelations['listing'] | BookingListItem['listing'],
): BookingImageSummary[] {
  return [...listing.images]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((image) => ({
      id: image.id,
      url: `/api/v1/listings/${listing.slug}/images/${image.id}`,
      altText: image.altText,
    }));
}

function toBookingSummary(booking: BookingWithRelations | BookingListItem): BookingSummaryResponse {
  return {
    id: booking.id,
    listing: {
      id: booking.listing.id,
      slug: booking.listing.slug,
      title: booking.listing.title,
      includedAccessories: booking.listing.includedAccessories ?? null,
      images: toBookingImages(booking.listing),
    },
    owner: toParticipant(booking.owner),
    borrower: toParticipant(booking.borrower),
    startAt: booking.startAt.toISOString(),
    endAt: booking.endAt.toISOString(),
    status: booking.status,
    version: booking.version,
    requestMessage: booking.requestMessage,
    approvedAt: booking.approvedAt?.toISOString() ?? null,
    cancelledAt: booking.cancelledAt?.toISOString() ?? null,
    completedAt: booking.completedAt?.toISOString() ?? null,
    returnedAt: booking.returnedAt?.toISOString() ?? null,
    agreement: (booking.agreementSnapshot as AgreementSnapshot | null) ?? null,
    agreementCapturedAt: booking.agreementCapturedAt?.toISOString() ?? null,
    createdAt: booking.createdAt.toISOString(),
    updatedAt: booking.updatedAt.toISOString(),
  };
}

export function toBookingDetail(
  booking: BookingWithRelations,
  evidence: Array<{ id: string; mimeType: string; sizeBytes: number; createdAt: Date }> = [],
): BookingDetailResponse {
  return {
    ...toBookingSummary(booking),
    events: booking.events.map((event) => ({
      id: event.id,
      eventType: event.eventType,
      fromStatus: event.fromStatus,
      toStatus: event.toStatus,
      actor:
        event.actor === null ? null : { id: event.actor.id, displayName: event.actor.displayName },
      note: event.note,
      createdAt: event.createdAt.toISOString(),
    })),
    handover:
      booking.handover === null
        ? null
        : {
            ownerConfirmedAt: booking.handover.ownerConfirmedAt?.toISOString() ?? null,
            borrowerConfirmedAt: booking.handover.borrowerConfirmedAt?.toISOString() ?? null,
            conditionNotes: booking.handover.conditionNotes,
          },
    returnRecord:
      booking.returnRecord === null
        ? null
        : {
            borrowerRequestedAt: booking.returnRecord.borrowerRequestedAt?.toISOString() ?? null,
            ownerConfirmedAt: booking.returnRecord.ownerConfirmedAt?.toISOString() ?? null,
            conditionNotes: booking.returnRecord.conditionNotes,
          },
    disputes: booking.disputes.map((dispute) => ({
      id: dispute.id,
      reason: dispute.reason,
      description: dispute.description,
      status: dispute.status,
      resolution: dispute.resolution,
      openedBy: { id: dispute.openedBy.id, displayName: dispute.openedBy.displayName },
      resolvedBy:
        dispute.resolvedBy === null
          ? null
          : { id: dispute.resolvedBy.id, displayName: dispute.resolvedBy.displayName },
      resolvedAt: dispute.resolvedAt?.toISOString() ?? null,
      createdAt: dispute.createdAt.toISOString(),
    })),
    evidence: evidence.map((item) => ({
      id: item.id,
      mimeType: item.mimeType,
      sizeBytes: item.sizeBytes,
      createdAt: item.createdAt.toISOString(),
      url: `/api/v1/bookings/${booking.id}/evidence/${item.id}`,
    })),
  };
}

export { toBookingSummary };
