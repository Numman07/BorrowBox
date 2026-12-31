/**
 * Booking overlap protection (blueprint §10.4).
 * Half-open intervals [startAt, endAt): a booking ending at the exact
 * instant another starts does not overlap it.
 * Runs against the isolated borrowbox_test database (see db-test-utils).
 */
import type { PrismaClient } from '../../src/generated/prisma/client';
import {
  createTestPrisma,
  truncateAll,
  createUser,
  createCategory,
  createListing,
  isConstraintViolation,
} from './db-test-utils';

const START = new Date('2030-03-10T12:00:00Z');
const MID = new Date('2030-03-12T12:00:00Z');
const END = new Date('2030-03-14T12:00:00Z');

async function setupListing(prisma: PrismaClient): Promise<{
  ownerId: string;
  borrowerId: string;
  listingId: string;
}> {
  const owner = await createUser(prisma, 'owner@example.com');
  const borrower = await createUser(prisma, 'borrower@example.com');
  const category = await createCategory(prisma, 'tools');
  const listing = await createListing(prisma, owner.id, category.id, 'drill-1');
  return { ownerId: owner.id, borrowerId: borrower.id, listingId: listing.id };
}

async function createBooking(
  prisma: PrismaClient,
  listingId: string,
  ownerId: string,
  borrowerId: string,
  startAt: Date,
  endAt: Date,
  status:
    | 'PENDING'
    | 'APPROVED'
    | 'REJECTED'
    | 'CANCELLED'
    | 'READY_FOR_PICKUP'
    | 'ACTIVE'
    | 'RETURN_REQUESTED'
    | 'DISPUTED'
    | 'COMPLETED' = 'PENDING',
): Promise<{ id: string }> {
  return prisma.booking.create({
    data: { listingId, ownerId, borrowerId, startAt, endAt, status },
    select: { id: true },
  });
}

async function approve(prisma: PrismaClient, bookingId: string): Promise<void> {
  await prisma.booking.update({
    where: { id: bookingId },
    data: { status: 'APPROVED', approvedAt: new Date() },
  });
}

/** The exclusion constraint must be what rejects the write. */
function isOverlapRejection(error: unknown): boolean {
  return isConstraintViolation(error, 'bookings_no_overlapping_confirmed', '23P01');
}

describe('Booking overlap protection', () => {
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

  it('allows multiple pending requests to coexist on overlapping dates', async () => {
    const { ownerId, borrowerId, listingId } = await setupListing(prisma);
    await createBooking(prisma, listingId, ownerId, borrowerId, START, END, 'PENDING');
    await createBooking(prisma, listingId, ownerId, borrowerId, START, END, 'PENDING');
    expect(await prisma.booking.count({ where: { status: 'PENDING' } })).toBe(2);
  });

  it('rejects a second overlapping approval for the same listing', async () => {
    const { ownerId, borrowerId, listingId } = await setupListing(prisma);
    const first = await createBooking(prisma, listingId, ownerId, borrowerId, START, END);
    const second = await createBooking(prisma, listingId, ownerId, borrowerId, START, END);
    await approve(prisma, first.id);
    let caught: unknown;
    try {
      await approve(prisma, second.id);
    } catch (error) {
      caught = error;
    }
    expect(isOverlapRejection(caught)).toBe(true);
    expect((await prisma.booking.findUnique({ where: { id: second.id } }))?.status).toBe('PENDING');
  });

  it('allows adjacent bookings: one ending exactly when the next starts', async () => {
    const { ownerId, borrowerId, listingId } = await setupListing(prisma);
    const first = await createBooking(prisma, listingId, ownerId, borrowerId, START, MID);
    const second = await createBooking(prisma, listingId, ownerId, borrowerId, MID, END);
    await approve(prisma, first.id);
    await approve(prisma, second.id);
    expect(await prisma.booking.count({ where: { status: 'APPROVED' } })).toBe(2);
  });

  it('allows the same dates on different listings', async () => {
    const owner = await createUser(prisma, 'owner@example.com');
    const borrower = await createUser(prisma, 'borrower@example.com');
    const category = await createCategory(prisma, 'tools');
    const first = await createListing(prisma, owner.id, category.id, 'drill-1');
    const second = await createListing(prisma, owner.id, category.id, 'drill-2');
    const b1 = await createBooking(prisma, first.id, owner.id, borrower.id, START, END);
    const b2 = await createBooking(prisma, second.id, owner.id, borrower.id, START, END);
    await approve(prisma, b1.id);
    await approve(prisma, b2.id);
    expect(await prisma.booking.count({ where: { status: 'APPROVED' } })).toBe(2);
  });

  it('does not let rejected or cancelled requests block dates', async () => {
    const { ownerId, borrowerId, listingId } = await setupListing(prisma);
    const blocked = await createBooking(prisma, listingId, ownerId, borrowerId, START, END);
    await createBooking(prisma, listingId, ownerId, borrowerId, START, END, 'REJECTED');
    await createBooking(prisma, listingId, ownerId, borrowerId, START, END, 'CANCELLED');
    await approve(prisma, blocked.id);
    expect(await prisma.booking.count({ where: { status: 'APPROVED' } })).toBe(1);

    // Cancelling the approved booking frees the dates again.
    await prisma.booking.update({
      where: { id: blocked.id },
      data: { status: 'CANCELLED', cancelledAt: new Date() },
    });
    const fresh = await createBooking(prisma, listingId, ownerId, borrowerId, START, END);
    await approve(prisma, fresh.id);
    expect((await prisma.booking.findUnique({ where: { id: fresh.id } }))?.status).toBe('APPROVED');
  });

  it('treats READY_FOR_PICKUP and RETURN_REQUESTED as date-blocking', async () => {
    const { ownerId, borrowerId, listingId } = await setupListing(prisma);
    const ready = await createBooking(
      prisma,
      listingId,
      ownerId,
      borrowerId,
      START,
      END,
      'READY_FOR_PICKUP',
    );
    const challenger = await createBooking(prisma, listingId, ownerId, borrowerId, START, END);
    let caught: unknown;
    try {
      await approve(prisma, challenger.id);
    } catch (error) {
      caught = error;
    }
    expect(isOverlapRejection(caught)).toBe(true);

    await prisma.booking.update({
      where: { id: ready.id },
      data: { status: 'RETURN_REQUESTED' },
    });
    let caughtAgain: unknown;
    try {
      await approve(prisma, challenger.id);
    } catch (error) {
      caughtAgain = error;
    }
    expect(isOverlapRejection(caughtAgain)).toBe(true);
  });

  it('treats DISPUTED bookings as still holding the dates', async () => {
    const { ownerId, borrowerId, listingId } = await setupListing(prisma);
    await createBooking(prisma, listingId, ownerId, borrowerId, START, END, 'DISPUTED');
    const challenger = await createBooking(prisma, listingId, ownerId, borrowerId, START, END);
    let caught: unknown;
    try {
      await approve(prisma, challenger.id);
    } catch (error) {
      caught = error;
    }
    expect(isOverlapRejection(caught)).toBe(true);
  });

  it('does not let a post-return dispute block new dates', async () => {
    const { ownerId, borrowerId, listingId } = await setupListing(prisma);
    // Returned early, then disputed: the case must not reacquire
    // the old reservation (returnedAt is the durable marker).
    const returned = await createBooking(prisma, listingId, ownerId, borrowerId, START, END);
    await prisma.booking.update({
      where: { id: returned.id },
      data: { status: 'DISPUTED', returnedAt: MID, completedAt: MID },
    });
    const fresh = await createBooking(prisma, listingId, ownerId, borrowerId, START, END);
    await approve(prisma, fresh.id);
    expect((await prisma.booking.findUnique({ where: { id: fresh.id } }))?.status).toBe('APPROVED');
    expect((await prisma.booking.findUnique({ where: { id: returned.id } }))?.status).toBe(
      'DISPUTED',
    );
  });

  it('does not let a completed booking block new dates', async () => {
    const { ownerId, borrowerId, listingId } = await setupListing(prisma);
    await createBooking(prisma, listingId, ownerId, borrowerId, START, END, 'COMPLETED');
    const fresh = await createBooking(prisma, listingId, ownerId, borrowerId, START, END);
    await approve(prisma, fresh.id);
    expect((await prisma.booking.findUnique({ where: { id: fresh.id } }))?.status).toBe('APPROVED');
  });
});
