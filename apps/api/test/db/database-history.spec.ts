/**
 * Historical record preservation (blueprint §6.2, §10.3).
 * Deleting or archiving a listing must not destroy booking history,
 * and audit history must survive the deletion of its actor.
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
} from './db-test-utils';

describe('Historical record preservation', () => {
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

  it('keeps bookings when a listing is soft-deleted', async () => {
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
    await prisma.listing.update({
      where: { id: listing.id },
      data: { deletedAt: new Date(), status: 'ARCHIVED' },
    });
    const kept = await prisma.booking.findUnique({ where: { id: booking.id } });
    expect(kept).not.toBeNull();
    expect(kept?.listingId).toBe(listing.id);
  });

  it('refuses to hard-delete a listing that has bookings', async () => {
    const owner = await createUser(prisma, 'owner@example.com');
    const borrower = await createUser(prisma, 'borrower@example.com');
    const category = await createCategory(prisma, 'books');
    const listing = await createListing(prisma, owner.id, category.id, 'book-1');
    await prisma.booking.create({
      data: {
        listingId: listing.id,
        ownerId: owner.id,
        borrowerId: borrower.id,
        startAt: new Date('2030-01-10T12:00:00Z'),
        endAt: new Date('2030-01-12T12:00:00Z'),
        status: 'PENDING',
      },
    });
    let caught: unknown;
    try {
      await prisma.listing.delete({ where: { id: listing.id } });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
    expect((caught as Prisma.PrismaClientKnownRequestError).code).toBe('P2003');
    expect(await prisma.listing.count()).toBe(1);
  });

  it('keeps audit logs when their actor is deleted, with actor set to null', async () => {
    const actor = await createUser(prisma, 'actor@example.com');
    const target = await createUser(prisma, 'target@example.com');
    const log = await prisma.auditLog.create({
      data: {
        actorId: actor.id,
        action: 'USER_WARNED',
        targetType: 'USER',
        targetId: target.id,
        metadataJson: { reason: 'Test audit entry' },
      },
    });
    await prisma.user.delete({ where: { id: actor.id } });
    const kept = await prisma.auditLog.findUnique({ where: { id: log.id } });
    expect(kept).not.toBeNull();
    expect(kept?.actorId).toBeNull();
    expect(kept?.action).toBe('USER_WARNED');
  });

  it('refuses to hard-delete a user who has bookings', async () => {
    const owner = await createUser(prisma, 'owner@example.com');
    const borrower = await createUser(prisma, 'borrower@example.com');
    const category = await createCategory(prisma, 'books');
    const listing = await createListing(prisma, owner.id, category.id, 'book-1');
    await prisma.booking.create({
      data: {
        listingId: listing.id,
        ownerId: owner.id,
        borrowerId: borrower.id,
        startAt: new Date('2030-01-10T12:00:00Z'),
        endAt: new Date('2030-01-12T12:00:00Z'),
        status: 'PENDING',
      },
    });
    let caught: unknown;
    try {
      await prisma.user.delete({ where: { id: borrower.id } });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
    expect((caught as Prisma.PrismaClientKnownRequestError).code).toBe('P2003');
  });

  it('cascades a booking deletion to its own events only, never to the listing', async () => {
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
        status: 'PENDING',
      },
    });
    await prisma.bookingEvent.create({
      data: {
        bookingId: booking.id,
        actorId: borrower.id,
        eventType: 'REQUESTED',
        toStatus: 'PENDING',
      },
    });
    await prisma.booking.delete({ where: { id: booking.id } });
    expect(await prisma.bookingEvent.count()).toBe(0);
    expect(await prisma.listing.count()).toBe(1);
  });
});
