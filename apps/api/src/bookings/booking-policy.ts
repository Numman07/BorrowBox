import type { BookingStatus } from '@prisma/client';

/**
 * The booking state machine (blueprint §14). Transitions are
 * explicit service methods only — a client never sends a target
 * status. Each entry names the states a booking may move to and
 * who may move it.
 *
 * Phase 5 implements: request (create), approve, reject, cancel
 * (PENDING by the borrower, APPROVED by either participant) and
 * expiry (system). READY_FOR_PICKUP, confirm-pickup,
 * request-return, confirm-return and disputes are Phase 6;
 * DISPUTED resolution is Phase 8.
 */
export type BookingAction =
  | 'approve'
  | 'reject'
  | 'cancel'
  | 'ready-for-pickup'
  | 'confirm-pickup'
  | 'request-return'
  | 'confirm-return'
  | 'dispute';

export const BOOKING_TRANSITIONS: Readonly<Record<BookingStatus, readonly BookingAction[]>> = {
  PENDING: ['approve', 'reject', 'cancel'],
  APPROVED: ['ready-for-pickup', 'cancel', 'dispute'],
  READY_FOR_PICKUP: ['confirm-pickup', 'cancel', 'dispute'],
  ACTIVE: ['request-return', 'dispute'],
  RETURN_REQUESTED: ['confirm-return', 'dispute'],
  DISPUTED: [],
  REJECTED: [],
  CANCELLED: [],
  EXPIRED: [],
  COMPLETED: [],
};

/** Statuses that block a listing's dates (blueprint §5.4, Phase 2
 * exclusion constraint). PENDING does not block; DISPUTED does. */
export const CONFIRMED_BOOKING_STATUSES: BookingStatus[] = [
  'APPROVED',
  'READY_FOR_PICKUP',
  'ACTIVE',
  'RETURN_REQUESTED',
  'DISPUTED',
];

/** Who may perform each Phase 5 action. 'either' means either
 * participant (owner or borrower). */
export function allowedActor(
  action: 'approve' | 'reject' | 'cancel',
  status: BookingStatus,
): 'owner' | 'borrower' | 'either' | null {
  if (!BOOKING_TRANSITIONS[status].includes(action)) return null;
  if (action === 'approve' || action === 'reject') return 'owner';
  // cancel in Phase 5: PENDING by the borrower only (the owner
  // rejects instead); APPROVED by either participant. The
  // READY_FOR_PICKUP cancel in the transition map arrives with
  // Phase 6, so it is not an allowed actor yet.
  if (status === 'PENDING') return 'borrower';
  if (status === 'APPROVED') return 'either';
  return null;
}

export function canTransition(status: BookingStatus, action: BookingAction): boolean {
  return BOOKING_TRANSITIONS[status].includes(action);
}
