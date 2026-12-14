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

  it('forbids cancellation from other states', () => {
    expect(allowedActor('cancel', 'READY_FOR_PICKUP')).toBeNull();
    expect(allowedActor('cancel', 'ACTIVE')).toBeNull();
    expect(allowedActor('cancel', 'COMPLETED')).toBeNull();
  });
});
