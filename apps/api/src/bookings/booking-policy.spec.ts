import { allowedActor, BOOKING_TRANSITIONS, canTransition } from './booking-policy';

describe('booking policy', () => {
  it('allows the Phase 5 transitions from PENDING', () => {
    expect(BOOKING_TRANSITIONS.PENDING).toEqual(['approve', 'reject', 'cancel']);
    expect(canTransition('PENDING', 'approve')).toBe(true);
    expect(canTransition('PENDING', 'reject')).toBe(true);
    expect(canTransition('PENDING', 'cancel')).toBe(true);
    expect(canTransition('PENDING', 'ready-for-pickup')).toBe(false);
  });

  it('allows ready-for-pickup, cancel and dispute from APPROVED', () => {
    expect(BOOKING_TRANSITIONS.APPROVED).toEqual(['ready-for-pickup', 'cancel', 'dispute']);
    expect(canTransition('APPROVED', 'approve')).toBe(false);
    expect(canTransition('APPROVED', 'cancel')).toBe(true);
  });

  it('keeps terminal states terminal', () => {
    for (const status of ['REJECTED', 'CANCELLED', 'EXPIRED', 'COMPLETED'] as const) {
      expect(BOOKING_TRANSITIONS[status]).toEqual([]);
      expect(canTransition(status, 'cancel')).toBe(false);
      expect(canTransition(status, 'approve')).toBe(false);
    }
  });

  it('lets DISPUTED bookings move only through authorized resolution', () => {
    expect(BOOKING_TRANSITIONS.DISPUTED).toEqual([]);
  });

  it('gives approve and reject to the owner only', () => {
    expect(allowedActor('approve', 'PENDING')).toBe('owner');
    expect(allowedActor('reject', 'PENDING')).toBe('owner');
    expect(allowedActor('approve', 'APPROVED')).toBeNull();
    expect(allowedActor('reject', 'APPROVED')).toBeNull();
  });

  it('gives PENDING cancellation to the borrower only', () => {
    expect(allowedActor('cancel', 'PENDING')).toBe('borrower');
  });

  it('gives APPROVED cancellation to either participant', () => {
    expect(allowedActor('cancel', 'APPROVED')).toBe('either');
  });

  it('gives READY_FOR_PICKUP cancellation to either participant (Phase 6)', () => {
    expect(allowedActor('cancel', 'READY_FOR_PICKUP')).toBe('either');
  });

  it('forbids cancellation from other states', () => {
    expect(allowedActor('cancel', 'ACTIVE')).toBeNull();
    expect(allowedActor('cancel', 'COMPLETED')).toBeNull();
  });

  it('gives the handover steps to the right participant', () => {
    expect(allowedActor('ready-for-pickup', 'APPROVED')).toBe('owner');
    expect(allowedActor('ready-for-pickup', 'PENDING')).toBeNull();
    expect(allowedActor('confirm-pickup', 'READY_FOR_PICKUP')).toBe('borrower');
    expect(allowedActor('confirm-pickup', 'APPROVED')).toBeNull();
    expect(allowedActor('request-return', 'ACTIVE')).toBe('borrower');
    expect(allowedActor('request-return', 'READY_FOR_PICKUP')).toBeNull();
    expect(allowedActor('confirm-return', 'RETURN_REQUESTED')).toBe('owner');
    expect(allowedActor('confirm-return', 'ACTIVE')).toBeNull();
  });

  it('lets either participant open a dispute from a live state', () => {
    for (const status of ['APPROVED', 'READY_FOR_PICKUP', 'ACTIVE', 'RETURN_REQUESTED'] as const) {
      expect(allowedActor('dispute', status)).toBe('either');
    }
    expect(allowedActor('dispute', 'PENDING')).toBeNull();
    expect(allowedActor('dispute', 'DISPUTED')).toBeNull();
    expect(allowedActor('dispute', 'COMPLETED')).toBeNull();
  });
});
