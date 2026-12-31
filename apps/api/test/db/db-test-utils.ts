/**
 * Shared helpers for the database integration tests (test/db/*).
 *
 * All database tests run against an isolated `borrowbox_test`
 * database — never against the development database. The URL comes
 * from the shared resolver (./db/test-database-url.ts), which
 * refuses any non-test target before the suite can migrate or
 * truncate anything.
 */
import { Prisma } from '../../src/generated/prisma/client';
import type { PrismaClient } from '../../src/generated/prisma/client';
import { createPrismaClient } from '../../src/database/prisma-client';
import { resolveTestDatabaseUrl, TEST_DATABASE_NAME } from './test-database-url';

export { TEST_DATABASE_NAME };

export function getTestDatabaseUrl(): string {
  return resolveTestDatabaseUrl();
}

/** A PrismaClient pointed at the isolated test database. */
export function createTestPrisma(): PrismaClient {
  // No Prisma logging: Prisma's raw warn/error output embeds
  // connection details, so it is disabled entirely (same as the
  // API service). Tests assert on thrown errors, not on log output.
  return createPrismaClient(getTestDatabaseUrl());
}

/**
 * Verifies the connected database is exactly the test database.
 * Called before any destructive statement: even if a URL were
 * misconfigured, truncation can never run against another database.
 */
export async function assertConnectedTestDatabase(prisma: PrismaClient): Promise<void> {
  const rows = await prisma.$queryRaw<Array<{ db: string }>>`
    SELECT current_database() AS "db"`;
  const connected = rows[0]?.db;
  if (connected !== TEST_DATABASE_NAME) {
    throw new Error(
      `Refusing to run database tests: connected database is "${connected ?? 'unknown'}", ` +
        `expected "${TEST_DATABASE_NAME}".`,
    );
  }
}

/**
 * Removes every row from every BorrowBox table. The migration-history
 * table is left alone. Used in beforeEach so each test starts clean.
 * Refuses to run unless the connected database is the test database.
 */
export async function truncateAll(prisma: PrismaClient): Promise<void> {
  await assertConnectedTestDatabase(prisma);
  const tables = [
    'audit_logs',
    'attachments',
    'disputes',
    'reports',
    'reviews',
    'notifications',
    'messages',
    'conversations',
    'return_records',
    'handovers',
    'booking_events',
    'bookings',
    'availability_blocks',
    'listing_images',
    'listings',
    'categories',
    'user_profiles',
    'users',
  ];
  await prisma.$executeRawUnsafe(
    `TRUNCATE ${tables.map((t) => `"${t}"`).join(', ')} RESTART IDENTITY CASCADE`,
  );
}

/** Minimal factory helpers so tests stay readable. */
export async function createUser(
  prisma: PrismaClient,
  email: string,
): Promise<{ id: string; email: string }> {
  return prisma.user.create({
    data: {
      email,
      passwordHash: 'seed-only-dummy-hash',
      displayName: email.split('@')[0] ?? 'Test User',
    },
    select: { id: true, email: true },
  });
}

export async function createCategory(prisma: PrismaClient, slug: string): Promise<{ id: string }> {
  return prisma.category.create({
    data: { name: slug, slug },
    select: { id: true },
  });
}

export async function createListing(
  prisma: PrismaClient,
  ownerId: string,
  categoryId: string,
  slug: string,
): Promise<{ id: string }> {
  return prisma.listing.create({
    data: {
      slug,
      title: `Test listing ${slug}`,
      description:
        'A synthetic test listing created by the database integration tests. Not a real item.',
      condition: 'GOOD',
      lendingMode: 'FREE',
      categoryId,
      ownerId,
      pickupArea: 'Test Area, Dhaka',
      status: 'PUBLISHED',
    },
    select: { id: true },
  });
}

/**
 * True when the error is the named PostgreSQL CHECK or exclusion
 * constraint firing.
 *
 * Prisma 7 (driver adapter) surfaces CHECK (SQLSTATE 23514) and
 * exclusion (SQLSTATE 23P01) failures with the raw PostgreSQL
 * error under meta.driverAdapterError.cause (originalCode +
 * originalMessage). The older Prisma 6 shapes are still accepted.
 * The SQLSTATE and the constraint name must both match, so a
 * different constraint firing still fails the test.
 */
export function isConstraintViolation(
  error: unknown,
  constraintName: string,
  sqlState: '23514' | '23P01',
): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    const cause = (
      error.meta?.driverAdapterError as
        { cause?: { originalCode?: string; originalMessage?: string } } | undefined
    )?.cause;
    if (cause !== undefined) {
      return (
        cause.originalCode === sqlState && (cause.originalMessage ?? '').includes(constraintName)
      );
    }
    if (error.code !== 'P2004') return false;
    const dbError = (error.meta?.database_error as string | undefined) ?? '';
    return dbError.includes(constraintName);
  }
  if (error instanceof Prisma.PrismaClientUnknownRequestError) {
    const message = error.message;
    return message.includes(`code: "${sqlState}"`) && message.includes(constraintName);
  }
  return false;
}

/**
 * The loser's error in a simultaneous overlapping-approval race.
 *
 * Two outcomes are both correct database behaviour, and which one
 * happens depends on the interleaving:
 * - 23P01 (exclusion violation): the loser waited for the winner
 *   to commit, then the constraint rejected its update.
 * - 40P01 (deadlock detected): both transactions waited on each
 *   other's speculative GiST index entries and PostgreSQL aborted
 *   one. The survivor then commits, so the final state is still
 *   exactly one APPROVED and one PENDING.
 * Either way the double-booking was prevented at the database.
 * The deterministic 23P01 case is also covered sequentially by
 * database-overlap.spec.ts.
 */
export function isOverlapRejection(error: unknown): boolean {
  if (isConstraintViolation(error, 'bookings_no_overlapping_confirmed', '23P01')) return true;
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    const cause = (
      error.meta?.driverAdapterError as
        { cause?: { originalCode?: string; originalMessage?: string } } | undefined
    )?.cause;
    if (
      cause?.originalCode === '40P01' &&
      (cause.originalMessage ?? '').includes('deadlock detected')
    ) {
      return true;
    }
  }
  if (error instanceof Prisma.PrismaClientUnknownRequestError) {
    return error.message.includes('code: "40P01"') && error.message.includes('deadlock detected');
  }
  return false;
}
