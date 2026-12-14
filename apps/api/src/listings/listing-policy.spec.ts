import {
  ACTIVE_BOOKING_STATUSES,
  BOOKING_TERMS_LOCKED_FIELDS,
  EDITABLE_STATUSES,
  TERMS_LOCKED_BOOKING_STATUSES,
  allowedFromStatuses,
  canTransition,
} from './listing-policy';

describe('listing status transitions', () => {
  it('publish is allowed from DRAFT and PAUSED only', () => {
    expect(canTransition('DRAFT', 'publish')).toBe(true);
    expect(canTransition('PAUSED', 'publish')).toBe(true);
    expect(canTransition('PUBLISHED', 'publish')).toBe(false);
    expect(canTransition('ARCHIVED', 'publish')).toBe(false);
    expect(canTransition('UNDER_REVIEW', 'publish')).toBe(false);
    expect(canTransition('REMOVED', 'publish')).toBe(false);
  });

  it('pause is allowed from PUBLISHED only', () => {
    expect(canTransition('PUBLISHED', 'pause')).toBe(true);
    expect(canTransition('DRAFT', 'pause')).toBe(false);
    expect(canTransition('PAUSED', 'pause')).toBe(false);
  });

  it('archive is allowed from DRAFT, PUBLISHED and PAUSED', () => {
    expect(canTransition('DRAFT', 'archive')).toBe(true);
    expect(canTransition('PUBLISHED', 'archive')).toBe(true);
    expect(canTransition('PAUSED', 'archive')).toBe(true);
    expect(canTransition('ARCHIVED', 'archive')).toBe(false);
    expect(canTransition('REMOVED', 'archive')).toBe(false);
  });

  it('names the allowed source states for error messages', () => {
    expect(allowedFromStatuses('publish')).toEqual(['DRAFT', 'PAUSED']);
  });
});

describe('listing editability', () => {
  it('only DRAFT, PUBLISHED and PAUSED are editable', () => {
    expect(EDITABLE_STATUSES).toEqual(['DRAFT', 'PUBLISHED', 'PAUSED']);
  });
});

describe('booking-driven rules', () => {
  it('every non-terminal booking blocks deletion', () => {
    expect(ACTIVE_BOOKING_STATUSES).toEqual([
      'PENDING',
      'APPROVED',
      'READY_FOR_PICKUP',
      'ACTIVE',
      'RETURN_REQUESTED',
      'DISPUTED',
    ]);
    for (const terminal of ['REJECTED', 'CANCELLED', 'EXPIRED', 'COMPLETED'] as const) {
      expect(ACTIVE_BOOKING_STATUSES).not.toContain(terminal);
    }
  });

  it('only approved-or-later bookings lock the terms', () => {
    expect(TERMS_LOCKED_BOOKING_STATUSES).not.toContain('PENDING');
    expect(TERMS_LOCKED_BOOKING_STATUSES).toContain('APPROVED');
    expect(TERMS_LOCKED_BOOKING_STATUSES).toContain('DISPUTED');
  });

  it('the locked fields are the agreed terms', () => {
    expect([...BOOKING_TERMS_LOCKED_FIELDS]).toEqual([
      'pickupArea',
      'rules',
      'optionalFee',
      'lendingMode',
      'includedAccessories',
    ]);
  });
});
