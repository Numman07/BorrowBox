/**
 * Shared guarded test-database preparation (follow-up §3).
 *
 * Refusal paths are tested with mocks: an unsafe target, or a
 * connection that lands on the wrong database, must throw
 * before the migration or seed command is invoked. The happy
 * path asserts the validated URL is what reaches both child
 * commands, the seed runs twice and the demo fixture is
 * verified by stable identifiers.
 *
 * The sentinel test runs against the real disposable test
 * database: an unrelated `@borrowbox.local` account (the exact
 * shape the old domain-wide cleanup deleted) and its listing
 * must survive run-owned cleanup for every suite prefix.
 */
import type { PrismaClient } from '../src/generated/prisma/client';
import { createPrismaClient } from '../src/database/prisma-client';
import {
  cleanupTestUsers,
  ADMIN_TEST_PREFIX,
  BOOKINGS_TEST_PREFIX,
  HANDOVER_TEST_PREFIX,
  LISTINGS_TEST_PREFIX,
  MESSAGES_TEST_PREFIX,
  NOTIFICATIONS_TEST_PREFIX,
  REPORTS_TEST_PREFIX,
  REVIEWS_TEST_PREFIX,
  SAVED_TEST_PREFIX,
  TEST_USER_PREFIX,
  USERS_TEST_PREFIX,
} from './auth-test-utils';
import { resolveTestDatabaseUrl } from './db/test-database-url';
import {
  migrateTestDatabase,
  prepareTestDatabase,
  type PrepareTestDatabaseDeps,
  type TestDatabaseConnection,
} from './test-db-setup';
import type { PrismaService } from '../src/database/prisma.service';

const VALID_URL = 'postgresql://borrowbox:secret@127.0.0.1:5433/borrowbox_test';

function fakeConnection(
  overrides: Partial<TestDatabaseConnection> = {},
): TestDatabaseConnection & { disconnected: boolean } {
  const connection = {
    disconnected: false,
    currentDatabase: jest.fn(() => Promise.resolve('borrowbox_test')),
    demoFixtureCounts: jest.fn(() => Promise.resolve({ users: 3, listings: 12, bookings: 11 })),
    disconnect: jest.fn(() => {
      connection.disconnected = true;
      return Promise.resolve();
    }),
    ...overrides,
  };
  return connection;
}

describe('prepareTestDatabase refusals (mocked)', () => {
  it('refuses an unsafe target before connecting or running any command', async () => {
    const connect = jest.fn();
    const runMigrate = jest.fn();
    const runSeed = jest.fn();
    const deps: PrepareTestDatabaseDeps = {
      resolveUrl: () => {
        throw new Error(
          'test-database-url: TEST_DATABASE_URL must name the borrowbox_test database',
        );
      },
      connect,
      runMigrate,
      runSeed,
    };
    await expect(prepareTestDatabase(deps)).rejects.toThrow('test-database-url');
    expect(connect).not.toHaveBeenCalled();
    expect(runMigrate).not.toHaveBeenCalled();
    expect(runSeed).not.toHaveBeenCalled();
  });

  it('refuses when the connection lands on the development database', async () => {
    const connection = fakeConnection({
      currentDatabase: jest.fn(() => Promise.resolve('borrowbox')),
    });
    const runMigrate = jest.fn();
    const runSeed = jest.fn();
    await expect(
      prepareTestDatabase({
        resolveUrl: () => VALID_URL,
        connect: () => connection,
        runMigrate,
        runSeed,
      }),
    ).rejects.toThrow('refusing to prepare database "borrowbox"');
    expect(runMigrate).not.toHaveBeenCalled();
    expect(runSeed).not.toHaveBeenCalled();
    expect(connection.disconnected).toBe(true);
  });

  it('refuses when the connected database cannot be determined', async () => {
    const connection = fakeConnection({
      currentDatabase: jest.fn(() => Promise.resolve(undefined)),
    });
    const runMigrate = jest.fn();
    await expect(
      migrateTestDatabase({ resolveUrl: () => VALID_URL, connect: () => connection, runMigrate }),
    ).rejects.toThrow('refusing to prepare database "unknown"');
    expect(runMigrate).not.toHaveBeenCalled();
  });

  it('fails when the demo fixture is incomplete after seeding', async () => {
    const connection = fakeConnection({
      demoFixtureCounts: jest.fn(() => Promise.resolve({ users: 3, listings: 12, bookings: 10 })),
    });
    await expect(
      prepareTestDatabase({
        resolveUrl: () => VALID_URL,
        connect: () => connection,
        runMigrate: jest.fn(),
        runSeed: jest.fn(),
      }),
    ).rejects.toThrow('demo fixture is incomplete');
    expect(connection.disconnected).toBe(true);
  });
});

describe('prepareTestDatabase happy path (mocked)', () => {
  it('passes the validated URL explicitly to migrate and both seed runs', async () => {
    const connection = fakeConnection();
    const runMigrate = jest.fn();
    const runSeed = jest.fn();
    const url = await prepareTestDatabase({
      resolveUrl: () => VALID_URL,
      connect: () => connection,
      runMigrate,
      runSeed,
    });
    expect(url).toBe(VALID_URL);
    expect(runMigrate).toHaveBeenCalledTimes(1);
    expect(runMigrate).toHaveBeenCalledWith(VALID_URL);
    expect(runSeed).toHaveBeenCalledTimes(2);
    expect(runSeed).toHaveBeenNthCalledWith(1, VALID_URL);
    expect(runSeed).toHaveBeenNthCalledWith(2, VALID_URL);
    expect(connection.disconnected).toBe(true);
  });

  it('migrateTestDatabase migrates without seeding', async () => {
    const connection = fakeConnection();
    const runMigrate = jest.fn();
    const runSeed = jest.fn();
    await migrateTestDatabase({
      resolveUrl: () => VALID_URL,
      connect: () => connection,
      runMigrate,
      runSeed,
    });
    expect(runMigrate).toHaveBeenCalledWith(VALID_URL);
    expect(runSeed).not.toHaveBeenCalled();
  });
});

describe('run-owned cleanup preserves unrelated accounts (sentinel)', () => {
  const SENTINEL_EMAIL = 'unrelated-check@borrowbox.local';
  let prisma: PrismaClient;
  let sentinelId: string;
  let sentinelListingId: string;

  beforeAll(async () => {
    prisma = createPrismaClient(resolveTestDatabaseUrl());
    // A previous interrupted run of this spec may have left the
    // sentinel behind; remove exactly that account and its
    // listings before recreating it (identified by its exact
    // address, created by this spec). Listings first: the owner
    // foreign key restricts deleting a user who owns listings.
    const leftover = await prisma.user.findUnique({
      where: { email: SENTINEL_EMAIL },
      select: { id: true },
    });
    if (leftover) {
      await prisma.listing.deleteMany({ where: { ownerId: leftover.id } });
      await prisma.user.deleteMany({ where: { id: leftover.id } });
    }
    const sentinel = await prisma.user.create({
      data: {
        email: SENTINEL_EMAIL,
        passwordHash: 'not-a-real-hash',
        displayName: 'Unrelated Check',
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
      },
    });
    sentinelId = sentinel.id;
    const category = await prisma.category.findFirstOrThrow({ where: { slug: 'books' } });
    const listing = await prisma.listing.create({
      data: {
        ownerId: sentinelId,
        categoryId: category.id,
        title: 'Sentinel listing (must survive cleanup)',
        slug: `sentinel-listing-${sentinelId.slice(0, 8)}`,
        description: 'Owned by an unrelated account; cleanup must preserve it.',
        condition: 'GOOD',
        lendingMode: 'FREE',
        pickupArea: 'Dhanmondi, Dhaka',
        status: 'PUBLISHED',
        publishedAt: new Date(),
      },
    });
    sentinelListingId = listing.id;
  }, 60000);

  afterAll(async () => {
    await prisma.listing.deleteMany({ where: { id: sentinelListingId } });
    await prisma.user.deleteMany({ where: { id: sentinelId } });
    await prisma.$disconnect();
  });

  it('cleanup for every suite prefix leaves the sentinel and its listing intact', async () => {
    const service = prisma as unknown as PrismaService;
    for (const prefix of [
      TEST_USER_PREFIX,
      USERS_TEST_PREFIX,
      LISTINGS_TEST_PREFIX,
      BOOKINGS_TEST_PREFIX,
      HANDOVER_TEST_PREFIX,
      MESSAGES_TEST_PREFIX,
      NOTIFICATIONS_TEST_PREFIX,
      REVIEWS_TEST_PREFIX,
      REPORTS_TEST_PREFIX,
      ADMIN_TEST_PREFIX,
      SAVED_TEST_PREFIX,
    ]) {
      await cleanupTestUsers(service, prefix);
    }
    const user = await prisma.user.findUnique({ where: { id: sentinelId } });
    expect(user?.email).toBe(SENTINEL_EMAIL);
    const listing = await prisma.listing.findUnique({ where: { id: sentinelListingId } });
    expect(listing?.ownerId).toBe(sentinelId);
  });
});
