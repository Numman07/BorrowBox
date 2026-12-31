/**
 * Concurrency: two independent database transactions attempt to
 * approve overlapping bookings for the same listing at the same time.
 * Exactly one approval must succeed (blueprint §16.1).
 *
 * This is a real concurrency test, not a sequential one: two separate
 * PrismaClients (two separate connections) run their approval
 * transactions concurrently. The exclusion constraint makes the
 * second transaction fail at the database — no application code and
 * no frontend check is involved.
 */
import type { PrismaClient } from '../../src/generated/prisma/client';
import { createPrismaClient } from '../../src/database/prisma-client';
import {
  createTestPrisma,
  truncateAll,
  createUser,
  createCategory,
  createListing,
  getTestDatabaseUrl,
  isOverlapRejection,
} from './db-test-utils';

const START = new Date('2030-04-10T12:00:00Z');
const END = new Date('2030-04-14T12:00:00Z');

describe('Concurrent booking approvals', () => {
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

  it('lets exactly one of two simultaneous overlapping approvals succeed', async () => {
    const owner = await createUser(prisma, 'owner@example.com');
    const borrower = await createUser(prisma, 'borrower@example.com');
    const category = await createCategory(prisma, 'tools');
    const listing = await createListing(prisma, owner.id, category.id, 'drill-1');
    const first = await prisma.booking.create({
      data: {
        listingId: listing.id,
        ownerId: owner.id,
        borrowerId: borrower.id,
        startAt: START,
        endAt: END,
        status: 'PENDING',
      },
      select: { id: true },
    });
    const second = await prisma.booking.create({
      data: {
        listingId: listing.id,
        ownerId: owner.id,
        borrowerId: borrower.id,
        startAt: START,
        endAt: END,
        status: 'PENDING',
      },
      select: { id: true },
    });

    // One approval transaction per booking, on its own connection,
    // started at the same time. Mirrors the Phase 5 approval flow:
    // lock the booking row, re-check, then approve.
    const approveInTransaction = async (bookingId: string): Promise<string> => {
      const client = createPrismaClient(getTestDatabaseUrl());
      try {
        return await client.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT * FROM "bookings" WHERE "id" = ${bookingId}::uuid FOR UPDATE`;
          const updated = await tx.booking.update({
            where: { id: bookingId },
            data: { status: 'APPROVED', approvedAt: new Date() },
            select: { id: true },
          });
          return updated.id;
        });
      } finally {
        await client.$disconnect();
      }
    };

    const results = await Promise.allSettled([
      approveInTransaction(first.id),
      approveInTransaction(second.id),
    ]);
    const succeeded = results.filter((r) => r.status === 'fulfilled');
    const failed = results.filter((r) => r.status === 'rejected');

    expect(succeeded).toHaveLength(1);
    expect(failed).toHaveLength(1);

    const rejection = failed[0].reason as unknown;
    // The loser fails at the database either way (23P01 exclusion
    // or 40P01 deadlock — see isOverlapRejection). The invariant
    // is that exactly one approval succeeded.
    expect(isOverlapRejection(rejection)).toBe(true);

    // Database state after the race: exactly one APPROVED, the other
    // still PENDING — the loser was not left half-approved.
    const approved = await prisma.booking.findMany({ where: { status: 'APPROVED' } });
    const pending = await prisma.booking.findMany({ where: { status: 'PENDING' } });
    expect(approved).toHaveLength(1);
    expect(pending).toHaveLength(1);
    expect(succeeded[0].status).toBe('fulfilled');
    if (succeeded[0].status === 'fulfilled') {
      expect(approved[0].id).toBe(succeeded[0].value);
    }
  });
});
