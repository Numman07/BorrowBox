import type { BookingStatus } from '../generated/prisma/client';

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
  COMPLETED: ['dispute'],
};

/** Statuses that can block a listing's dates (blueprint §5.4,
 * Phase 2 exclusion constraint). PENDING does not block. A
 * DISPUTED booking blocks only while the item is still held
 * (returnedAt is null); a post-return dispute is a case about a
 * returned item and never reacquires its old reservation. Every
 * date-blocking query must therefore also require
 * returnedAt: null, exactly like the exclusion constraint. */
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
  // COMPLETED is terminal for the lifecycle, but a participant
  // may still open a post-return dispute inside the window
  // below; isDisputableBooking enforces that window.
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

/** States from which a dispute may be opened while the booking
 * is live. COMPLETED is handled separately below. */
export const LIVE_DISPUTABLE_STATUSES: BookingStatus[] = [
  'APPROVED',
  'READY_FOR_PICKUP',
  'ACTIVE',
  'RETURN_REQUESTED',
];

/** Post-return dispute window: 7 days after the original return. */
export const DISPUTE_AFTER_RETURN_MS = 7 * 24 * 60 * 60 * 1000;

export interface DisputableBooking {
  status: string;
  returnedAt: Date | null;
  completedAt: Date | null;
}

/**
 * The immutable start of the post-return dispute window: the
 * earliest recorded return/completion time. returnedAt is the
 * durable marker; completedAt is the legacy fallback for rows
 * completed before returnedAt existed. Taking the earliest of
 * the two means a later staff resolution can never restart the
 * window, even on legacy rows whose completedAt was rewritten.
 */
export function disputeWindowStart(booking: {
  returnedAt: Date | null;
  completedAt: Date | null;
}): Date | null {
  const times = [booking.returnedAt, booking.completedAt]
    .filter((value): value is Date => value !== null)
    .map((value) => value.getTime());
  return times.length === 0 ? null : new Date(Math.min(...times));
}

export function disputeDeadline(booking: {
  returnedAt: Date | null;
  completedAt: Date | null;
}): Date | null {
  const start = disputeWindowStart(booking);
  return start === null ? null : new Date(start.getTime() + DISPUTE_AFTER_RETURN_MS);
}

/**
 * Either participant may dispute a live booking, or a completed
 * booking up to and including exactly 7 days after the original
 * return (blueprint §4.3: damage is often found on inspection
 * after the return is confirmed).
 */
export function isDisputableBooking(booking: DisputableBooking, now: number = Date.now()): boolean {
  if (LIVE_DISPUTABLE_STATUSES.includes(booking.status as BookingStatus)) return true;
  if (booking.status !== 'COMPLETED') return false;
  const deadline = disputeDeadline(booking);
  return deadline !== null && now <= deadline.getTime();
}
