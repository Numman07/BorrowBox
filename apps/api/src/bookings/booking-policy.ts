import type { BookingStatus } from '@prisma/client';

/**
 * The booking state machine (blueprint §14). Transitions are
 * explicit service methods only — a client never sends a target
 * status. Each entry names the states a booking may move to and
 * who may move it.
 *
 * Phase 5 implements: request (create), approve, reject, cancel
 * (PENDING by the borrower, APPROVED by either participant) and
 * expiry (system). Phase 6 implements READY_FOR_PICKUP,
 * confirm-pickup, request-return, confirm-return, cancel from
 * READY_FOR_PICKUP and disputes; DISPUTED resolution is Phase 8.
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

/** Who may perform each action. 'either' means either
 * participant (owner or borrower). */
export function allowedActor(
  action: BookingAction,
  status: BookingStatus,
): 'owner' | 'borrower' | 'either' | null {
  if (!BOOKING_TRANSITIONS[status].includes(action)) return null;
  if (action === 'approve' || action === 'reject') return 'owner';
  if (action === 'ready-for-pickup') return 'owner';
  if (action === 'confirm-pickup') return 'borrower';
  if (action === 'request-return') return 'borrower';
  if (action === 'confirm-return') return 'owner';
  if (action === 'dispute') return 'either';
  // cancel: PENDING by the borrower only (the owner rejects
  // instead); APPROVED and READY_FOR_PICKUP by either
  // participant. (READY_FOR_PICKUP cancel arrived with
  // Phase 6; Phase 5 deliberately did not allow it yet.)
  if (status === 'PENDING') return 'borrower';
  if (status === 'APPROVED' || status === 'READY_FOR_PICKUP') return 'either';
  return null;
}

export function canTransition(status: BookingStatus, action: BookingAction): boolean {
  return BOOKING_TRANSITIONS[status].includes(action);
}
