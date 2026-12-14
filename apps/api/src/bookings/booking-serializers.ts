import type { Prisma } from '@prisma/client';

export const BOOKING_INCLUDE = {
  listing: { include: { images: true } },
  owner: { include: { profile: true } },
  borrower: { include: { profile: true } },
  events: { include: { actor: true }, orderBy: { createdAt: 'asc' } },
} as const;

export type BookingWithRelations = Prisma.BookingGetPayload<{
  include: typeof BOOKING_INCLUDE;
}>;

export type BookingListItem = Prisma.BookingGetPayload<{
  include: {
    listing: { include: { images: true } };
    owner: { include: { profile: true } };
    borrower: { include: { profile: true } };
  };
}>;

export interface ParticipantSummary {
  id: string;
  displayName: string;
  approximateArea: string | null;
  avatarUrl: string | null;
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

export interface BookingSummaryResponse {
  id: string;
  listing: {
    id: string;
    slug: string;
    title: string;
    images: BookingImageSummary[];
  };
  owner: ParticipantSummary;
  borrower: ParticipantSummary;
  startAt: string;
  endAt: string;
  status: string;
  requestMessage: string | null;
  approvedAt: string | null;
  cancelledAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BookingDetailResponse extends BookingSummaryResponse {
  events: BookingEventResponse[];
}

function toParticipant(user: {
  id: string;
  displayName: string;
  profile: { approximateArea: string | null; avatarKey: string | null } | null;
}): ParticipantSummary {
  return {
    id: user.id,
    displayName: user.displayName,
    approximateArea: user.profile?.approximateArea ?? null,
    avatarUrl:
      user.profile?.avatarKey !== null && user.profile?.avatarKey !== undefined
        ? `/api/v1/users/${user.id}/avatar`
        : null,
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
      images: toBookingImages(booking.listing),
    },
    owner: toParticipant(booking.owner),
    borrower: toParticipant(booking.borrower),
    startAt: booking.startAt.toISOString(),
    endAt: booking.endAt.toISOString(),
    status: booking.status,
    requestMessage: booking.requestMessage,
    approvedAt: booking.approvedAt?.toISOString() ?? null,
    cancelledAt: booking.cancelledAt?.toISOString() ?? null,
    completedAt: booking.completedAt?.toISOString() ?? null,
    createdAt: booking.createdAt.toISOString(),
    updatedAt: booking.updatedAt.toISOString(),
  };
}

export function toBookingDetail(booking: BookingWithRelations): BookingDetailResponse {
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
  };
}

export { toBookingSummary };
