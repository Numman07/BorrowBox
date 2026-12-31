import type { BookingStatus, ListingStatus } from '../generated/prisma/client';

/**
 * Listing policy (blueprint §5.2, §5.4, §6.2).
 *
 * States: DRAFT → PUBLISHED ⇄ PAUSED → ARCHIVED, plus
 * UNDER_REVIEW / REMOVED which only moderation (Phase 8) sets.
 * Deletion is a soft delete (status REMOVED + deletedAt) and is
 * refused while an active booking exists — the listing is
 * archived/hidden instead so history survives.
 */

/** Bookings that make deletion unsafe (every non-terminal state). */
export const ACTIVE_BOOKING_STATUSES: BookingStatus[] = [
  'PENDING',
  'APPROVED',
  'READY_FOR_PICKUP',
  'ACTIVE',
  'RETURN_REQUESTED',
  'DISPUTED',
];

/**
 * Bookings that lock the agreed terms: once a booking is
 * approved, the owner cannot change pickup area, rules, fee,
 * lending mode or included accessories without the borrower's
 * consent (blueprint §6.2). A merely PENDING request does not
 * lock anything — nothing has been agreed yet.
 */
export const TERMS_LOCKED_BOOKING_STATUSES: BookingStatus[] = [
  'APPROVED',
  'READY_FOR_PICKUP',
  'ACTIVE',
  'RETURN_REQUESTED',
  'DISPUTED',
];

/** Booked date ranges block availability (same set as the
 * database exclusion constraint's blocking states). Queries
 * using this set must also require returnedAt: null, so a
 * post-return dispute never blocks dates or locks terms. */
export const CONFIRMED_BOOKING_STATUSES: BookingStatus[] = TERMS_LOCKED_BOOKING_STATUSES;

/** Listing fields that are booking terms and lock on approval. */
export const BOOKING_TERMS_LOCKED_FIELDS = [
  'pickupArea',
  'rules',
  'optionalFee',
  'lendingMode',
  'includedAccessories',
] as const;

export type ListingAction = 'publish' | 'pause' | 'archive';

const ALLOWED_TRANSITIONS: Record<ListingAction, ListingStatus[]> = {
  publish: ['DRAFT', 'PAUSED'],
  pause: ['PUBLISHED'],
  archive: ['DRAFT', 'PUBLISHED', 'PAUSED'],
};

/** Statuses the owner may still edit. Archived / removed /
 * under-review listings are frozen. */
export const EDITABLE_STATUSES: ListingStatus[] = ['DRAFT', 'PUBLISHED', 'PAUSED'];

export function canTransition(status: ListingStatus, action: ListingAction): boolean {
  return ALLOWED_TRANSITIONS[action].includes(status);
}

export function allowedFromStatuses(action: ListingAction): ListingStatus[] {
  return ALLOWED_TRANSITIONS[action];
}
