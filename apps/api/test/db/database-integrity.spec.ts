/**
 * Database integrity: uniqueness, CHECK constraints, foreign keys and
 * one-to-one relationships (blueprint §10.3).
 * Runs against the isolated borrowbox_test database (see db-test-utils).
 */
import type { PrismaClient } from '../../src/generated/prisma/client';
import { Prisma } from '../../src/generated/prisma/client';
import {
  createTestPrisma,
  truncateAll,
  createUser,
  createCategory,
  createListing,
  isConstraintViolation,
} from './db-test-utils';

/** Asserts a Prisma database-constraint failure naming the constraint. */
async function expectConstraintError(
  promise: Promise<unknown>,
  constraintName: string,
): Promise<void> {
  let caught: unknown;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  expect(isConstraintViolation(caught, constraintName, '23514')).toBe(true);
}

async function expectUniqueError(promise: Promise<unknown>): Promise<void> {
  let caught: unknown;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
  expect((caught as Prisma.PrismaClientKnownRequestError).code).toBe('P2002');
}

/**
 * A reversed booking range cannot even be stored: the generated
 * `period` column's tstzrange() rejects it ("range lower bound must
 * be less than or equal to range upper bound") before the
 * bookings_start_before_end CHECK is evaluated. The CHECK is
 * defense-in-depth — it is what rejects the equal case, where the
 * range would be valid but empty.
 */
async function expectRangeConstructionError(promise: Promise<unknown>): Promise<void> {
  let caught: unknown;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(Error);
  const detail = `${(caught as Error).message} ${JSON.stringify(
    (caught as { meta?: unknown }).meta ?? {},
  )}`;
  expect(detail).toContain('range lower bound must be less than or equal to range upper bound');
}

describe('Database integrity', () => {
  let prisma: PrismaClient;

  beforeAll(() => {
    prisma = createTestPrisma();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await truncateAll(prisma);
  });

  it('rejects a duplicate email and treats email case-insensitively', async () => {
    await createUser(prisma, 'Test@Example.com');
    await expectUniqueError(createUser(prisma, 'test@example.com'));
    await expectUniqueError(createUser(prisma, 'TEST@EXAMPLE.COM'));
    expect(await prisma.user.count()).toBe(1);
  });

  it('rejects duplicate listing slugs and duplicate category names/slugs', async () => {
    const owner = await createUser(prisma, 'owner@example.com');
    const category = await createCategory(prisma, 'tools');
    await createListing(prisma, owner.id, category.id, 'my-drill');
    await expectUniqueError(createListing(prisma, owner.id, category.id, 'my-drill'));
    await expectUniqueError(createCategory(prisma, 'tools'));
    await expectUniqueError(prisma.category.create({ data: { name: 'Tools 2', slug: 'tools' } }));
  });

  it('rejects review ratings outside 1–5 and accepts 1 and 5', async () => {
    const owner = await createUser(prisma, 'owner@example.com');
    const borrower = await createUser(prisma, 'borrower@example.com');
    const category = await createCategory(prisma, 'books');
    const listing = await createListing(prisma, owner.id, category.id, 'book-1');
    const booking = await prisma.booking.create({
      data: {
        listingId: listing.id,
        ownerId: owner.id,
        borrowerId: borrower.id,
        startAt: new Date('2030-01-10T12:00:00Z'),
        endAt: new Date('2030-01-12T12:00:00Z'),
        status: 'COMPLETED',
      },
    });
    const reviewData = {
      bookingId: booking.id,
      reviewerId: borrower.id,
      revieweeId: owner.id,
      comment: 'Fine.',
    };
    await expectConstraintError(
      prisma.review.create({ data: { ...reviewData, rating: 0 } }),
      'reviews_rating_1_to_5',
    );
    await expectConstraintError(
      prisma.review.create({ data: { ...reviewData, rating: 6 } }),
      'reviews_rating_1_to_5',
    );
    const low = await prisma.review.create({ data: { ...reviewData, rating: 1 } });
    expect(low.rating).toBe(1);
    await prisma.review.delete({ where: { id: low.id } });
    const high = await prisma.review.create({ data: { ...reviewData, rating: 5 } });
    expect(high.rating).toBe(5);
  });

  it('allows only one review per reviewer per booking', async () => {
    const owner = await createUser(prisma, 'owner@example.com');
    const borrower = await createUser(prisma, 'borrower@example.com');
    const category = await createCategory(prisma, 'books');
    const listing = await createListing(prisma, owner.id, category.id, 'book-1');
    const booking = await prisma.booking.create({
      data: {
        listingId: listing.id,
        ownerId: owner.id,
        borrowerId: borrower.id,
        startAt: new Date('2030-01-10T12:00:00Z'),
        endAt: new Date('2030-01-12T12:00:00Z'),
        status: 'COMPLETED',
      },
    });
    await prisma.review.create({
      data: { bookingId: booking.id, reviewerId: borrower.id, revieweeId: owner.id, rating: 5 },
    });
    await expectUniqueError(
      prisma.review.create({
        data: { bookingId: booking.id, reviewerId: borrower.id, revieweeId: owner.id, rating: 4 },
      }),
    );
    // The other participant may still review — the uniqueness is per reviewer.
    const otherWay = await prisma.review.create({
      data: { bookingId: booking.id, reviewerId: owner.id, revieweeId: borrower.id, rating: 5 },
    });
    expect(otherWay.reviewerId).toBe(owner.id);
  });

  it('rejects self-reviews', async () => {
    const owner = await createUser(prisma, 'owner@example.com');
    const borrower = await createUser(prisma, 'borrower@example.com');
    const category = await createCategory(prisma, 'books');
    const listing = await createListing(prisma, owner.id, category.id, 'book-1');
    const booking = await prisma.booking.create({
      data: {
        listingId: listing.id,
        ownerId: owner.id,
        borrowerId: borrower.id,
        startAt: new Date('2030-01-10T12:00:00Z'),
        endAt: new Date('2030-01-12T12:00:00Z'),
        status: 'COMPLETED',
      },
    });
    await expectConstraintError(
      prisma.review.create({
        data: { bookingId: booking.id, reviewerId: owner.id, revieweeId: owner.id, rating: 5 },
      }),
      'reviews_no_self_review',
    );
  });

  it('rejects bookings and availability blocks where end is not after start', async () => {
    const owner = await createUser(prisma, 'owner@example.com');
    const borrower = await createUser(prisma, 'borrower@example.com');
    const category = await createCategory(prisma, 'books');
    const listing = await createListing(prisma, owner.id, category.id, 'book-1');
    const bookingData = {
      listingId: listing.id,
      ownerId: owner.id,
      borrowerId: borrower.id,
    };
    await expectRangeConstructionError(
      prisma.booking.create({
        data: {
          ...bookingData,
          startAt: new Date('2030-01-12T12:00:00Z'),
          endAt: new Date('2030-01-10T12:00:00Z'),
        },
      }),
    );
    await expectConstraintError(
      prisma.booking.create({
        data: {
          ...bookingData,
          startAt: new Date('2030-01-10T12:00:00Z'),
          endAt: new Date('2030-01-10T12:00:00Z'),
        },
      }),
      'bookings_start_before_end',
    );
    await expectConstraintError(
      prisma.availabilityBlock.create({
        data: {
          listingId: listing.id,
          startAt: new Date('2030-02-05T12:00:00Z'),
          endAt: new Date('2030-02-05T12:00:00Z'),
        },
      }),
      'availability_blocks_start_before_end',
    );
  });

  it('rejects bookings where owner and borrower are the same user', async () => {
    const owner = await createUser(prisma, 'owner@example.com');
    const category = await createCategory(prisma, 'books');
    const listing = await createListing(prisma, owner.id, category.id, 'book-1');
    await expectConstraintError(
      prisma.booking.create({
        data: {
          listingId: listing.id,
          ownerId: owner.id,
          borrowerId: owner.id,
          startAt: new Date('2030-01-10T12:00:00Z'),
          endAt: new Date('2030-01-12T12:00:00Z'),
        },
      }),
      'bookings_owner_differs_from_borrower',
    );
  });

  it('rejects negative optional fees and enforces foreign keys', async () => {
    const owner = await createUser(prisma, 'owner@example.com');
    const borrower = await createUser(prisma, 'borrower@example.com');
    const category = await createCategory(prisma, 'books');
    await expectConstraintError(
      prisma.listing.create({
        data: {
          slug: 'negative-fee',
          title: 'Negative fee listing',
          description: 'A listing with a negative fee, which must be rejected by the database.',
          condition: 'GOOD',
          lendingMode: 'FEE',
          optionalFee: '-5.00',
          categoryId: category.id,
          ownerId: owner.id,
          pickupArea: 'Test Area',
        },
      }),
      'listings_optional_fee_non_negative',
    );
    let fkError: unknown;
    try {
      await prisma.booking.create({
        data: {
          listingId: '00000000-0000-4000-8000-000000000000',
          ownerId: owner.id,
          borrowerId: borrower.id,
          startAt: new Date('2030-01-10T12:00:00Z'),
          endAt: new Date('2030-01-12T12:00:00Z'),
        },
      });
    } catch (error) {
      fkError = error;
    }
    expect(fkError).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
    expect((fkError as Prisma.PrismaClientKnownRequestError).code).toBe('P2003');
  });

  it('enforces one profile, one handover, one return record and one conversation per booking/user', async () => {
    const owner = await createUser(prisma, 'owner@example.com');
    const borrower = await createUser(prisma, 'borrower@example.com');
    await prisma.userProfile.create({ data: { userId: owner.id, bio: 'First profile' } });
    await expectUniqueError(
      prisma.userProfile.create({ data: { userId: owner.id, bio: 'Second profile' } }),
    );

    const category = await createCategory(prisma, 'books');
    const listing = await createListing(prisma, owner.id, category.id, 'book-1');
    const booking = await prisma.booking.create({
      data: {
        listingId: listing.id,
        ownerId: owner.id,
        borrowerId: borrower.id,
        startAt: new Date('2030-01-10T12:00:00Z'),
        endAt: new Date('2030-01-12T12:00:00Z'),
        status: 'ACTIVE',
      },
    });
    await prisma.handover.create({ data: { bookingId: booking.id } });
    await expectUniqueError(prisma.handover.create({ data: { bookingId: booking.id } }));
    await prisma.returnRecord.create({ data: { bookingId: booking.id } });
    await expectUniqueError(prisma.returnRecord.create({ data: { bookingId: booking.id } }));
    await prisma.conversation.create({ data: { bookingId: booking.id } });
    await expectUniqueError(prisma.conversation.create({ data: { bookingId: booking.id } }));
  });

  it('rejects a booking whose owner does not match the listing owner', async () => {
    const owner = await createUser(prisma, 'listing-owner@example.com');
    const other = await createUser(prisma, 'other-user@example.com');
    const borrower = await createUser(prisma, 'borrower-x@example.com');
    const category = await createCategory(prisma, 'owner-mismatch');
    const listing = await createListing(prisma, owner.id, category.id, 'owner-mismatch-listing');
    const attempt = (ownerId: string, borrowerId: string): Promise<unknown> =>
      prisma.booking.create({
        data: {
          listingId: listing.id,
          ownerId,
          borrowerId,
          status: 'PENDING',
          startAt: new Date('2030-01-01T00:00:00.000Z'),
          endAt: new Date('2030-01-03T00:00:00.000Z'),
        },
      });
    // Plain mismatch: a different user named as the owner.
    await expectConstraintError(
      attempt(other.id, borrower.id),
      'booking owner does not match listing owner',
    );
    // Disguised self-booking: the listing owner smuggled in as the
    // borrower while another user is named owner.
    await expectConstraintError(
      attempt(other.id, owner.id),
      'booking owner does not match listing owner',
    );
    // The matching owner is still accepted.
    const valid = await attempt(owner.id, borrower.id);
    expect((valid as { ownerId: string }).ownerId).toBe(owner.id);
  });
});
