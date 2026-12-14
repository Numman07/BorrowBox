import { execSync } from 'node:child_process';
import { join } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { resolveTestDatabaseUrl } from '../apps/api/test/db/test-database-url';

/**
 * Playwright global setup (correction D2).
 *
 * The browser run gets a clean, disposable fixture instead of
 * sharing the development database with the API specs:
 *
 * 1. The test database URL is resolved and validated (exactly
 *    `borrowbox_test` on localhost — anything else throws before
 *    a row is touched).
 * 2. Only test-owned rows are removed: every `@borrowbox.local`
 *    user except the three seeded demo accounts, plus their
 *    dependents in foreign-key-safe order. Unrelated history —
 *    the seeded demo data and anything else in the database —
 *    is preserved, the same rule the seed itself follows.
 * 3. Migrations are deployed and the seed runs twice, exactly
 *    as the gates script prepares the database.
 * 4. The starting counts are verified (3 users, 12 listings,
 *    11 bookings); a mismatch fails the run instead of letting
 *    tests run against a wrong fixture.
 *
 * The config sets DATABASE_URL/TEST_DATABASE_URL to the same
 * resolved URL, so the API server the run starts and every spec's
 * PrismaClient connect to this database.
 */
const DEMO_EMAILS = [
  'ayesha.demo@borrowbox.local',
  'tanvir.demo@borrowbox.local',
  'nusrat.demo@borrowbox.local',
];

export default async function globalSetup(): Promise<void> {
  const testUrl = resolveTestDatabaseUrl();
  const prisma = new PrismaClient({ datasources: { db: { url: testUrl } } });
  try {
    // 2. Remove only test-owned rows: every `@borrowbox.local`
    // user except the three seeded demo accounts, plus their
    // dependents in foreign-key-safe order. Unrelated history —
    // the seeded demo data and anything else in the database —
    // is preserved, the same rule the seed itself follows.
    const owned = await prisma.user.findMany({
      where: {
        email: { endsWith: '@borrowbox.local' },
        NOT: { email: { in: DEMO_EMAILS } },
      },
      select: { id: true },
    });
    const ownedIds = owned.map((user) => user.id);
    const ownedListings = await prisma.listing.findMany({
      where: { ownerId: { in: ownedIds } },
      select: { id: true },
    });
    const listingIds = ownedListings.map((listing) => listing.id);
    const ownedBookings = await prisma.booking.findMany({
      where: { listingId: { in: listingIds } },
      select: { id: true },
    });
    const bookingIds = ownedBookings.map((booking) => booking.id);
    await prisma.savedItem.deleteMany({
      where: { OR: [{ listingId: { in: listingIds } }, { userId: { in: ownedIds } }] },
    });
    await prisma.attachment.deleteMany({
      where: { uploaderId: { in: ownedIds } },
    });
    await prisma.report.deleteMany({ where: { reporterId: { in: ownedIds } } });
    await prisma.review.deleteMany({
      where: { OR: [{ bookingId: { in: bookingIds } }, { reviewerId: { in: ownedIds } }] },
    });
    await prisma.dispute.deleteMany({
      where: { OR: [{ bookingId: { in: bookingIds } }, { openedById: { in: ownedIds } }] },
    });
    await prisma.booking.deleteMany({ where: { listingId: { in: listingIds } } });
    await prisma.listing.deleteMany({ where: { id: { in: listingIds } } });
    await prisma.user.deleteMany({ where: { id: { in: ownedIds } } });

    // 3. Migrate + seed twice against the test database.
    // The seed is invoked directly with node (like the gates
    // script), not through `prisma db seed`: the Prisma CLI
    // reloads the root .env for the child process and the file's
    // development DATABASE_URL would win over the test URL.
    // The URL travels in the child's environment, never on the
    // command line.
    const root = join(__dirname, '..');
    const schema = join(root, 'apps', 'api', 'prisma', 'schema.prisma');
    const prismaBin = join(root, 'node_modules', '.bin', 'prisma');
    const seedPath = join(root, 'apps', 'api', 'prisma', 'seed.ts');
    const env = { ...process.env, DATABASE_URL: testUrl, NODE_ENV: 'test' };
    execSync(`"${prismaBin}" migrate deploy --schema "${schema}"`, { stdio: 'inherit', env });
    execSync(`node --import tsx "${seedPath}"`, { stdio: 'inherit', env, cwd: root });
    execSync(`node --import tsx "${seedPath}"`, { stdio: 'inherit', env, cwd: root });

    // 4. Verify the starting fixture by its stable identifiers:
    // the three demo users, their 12 listings and the 11
    // bookings on those listings. Other rows (for example the
    // database suite's example.com fixtures) are unrelated
    // history and are preserved, so total counts are not the
    // check — the seed fixture itself is.
    const demoUserIds = (
      await prisma.user.findMany({
        where: { email: { in: DEMO_EMAILS } },
        select: { id: true },
      })
    ).map((user) => user.id);
    const seededListingIds = (
      await prisma.listing.findMany({
        where: { ownerId: { in: demoUserIds } },
        select: { id: true },
      })
    ).map((listing) => listing.id);
    const seededBookings = await prisma.booking.count({
      where: { listingId: { in: seededListingIds } },
    });
    if (demoUserIds.length !== 3 || seededListingIds.length !== 12 || seededBookings !== 11) {
      throw new Error(
        `browser fixture is incomplete: demo users=${demoUserIds.length} seeded listings=${seededListingIds.length} seeded bookings=${seededBookings} (expected 3/12/11)`,
      );
    }
  } finally {
    await prisma.$disconnect();
  }
}
