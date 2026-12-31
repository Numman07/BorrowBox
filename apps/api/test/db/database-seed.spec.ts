/**
 * Seed idempotency: running the development seed twice must not
 * create duplicate records (blueprint §22).
 *
 * The seed is run against the isolated borrowbox_test database by
 * pointing DATABASE_URL at it before the seed module is loaded.
 */
import type { PrismaClient } from '../../src/generated/prisma/client';
import { createTestPrisma, truncateAll, getTestDatabaseUrl } from './db-test-utils';

describe('Seed idempotency', () => {
  let prisma: PrismaClient;

  beforeAll(() => {
    prisma = createTestPrisma();
  });

  afterAll(async () => {
    await prisma.$disconnect();
    const { seedPrisma } = await import('../../prisma/seed');
    await seedPrisma.$disconnect();
  });

  beforeEach(async () => {
    await truncateAll(prisma);
  });

  it('produces the same record counts after two runs', async () => {
    process.env.DATABASE_URL = getTestDatabaseUrl();
    process.env.NODE_ENV = 'test';
    // The seed module creates its PrismaClient at import time, so it
    // must be loaded after DATABASE_URL points at the test database.
    const { seed } = await import('../../prisma/seed');

    await seed();
    const first = await countAll(prisma);
    await seed();
    const second = await countAll(prisma);

    expect(second).toEqual(first);
    expect(first).toEqual({
      users: 3,
      categories: 8,
      listings: 12,
      listingImages: 12,
      availabilityBlocks: 2,
      bookings: 11,
      bookingEvents: 38,
      handovers: 6,
      returnRecords: 3,
      conversations: 2,
      messages: 5,
      notifications: 4,
      reviews: 4,
      disputes: 1,
      reports: 1,
      attachments: 1,
      auditLogs: 1,
    });
  });

  it('repairs a colliding category display name left by another test suite', async () => {
    process.env.DATABASE_URL = getTestDatabaseUrl();
    process.env.NODE_ENV = 'test';
    const { seed } = await import('../../prisma/seed');
    await seed();
    const before = await countAll(prisma);

    // Database suites create categories by slug with the slug as the
    // display name (createCategory(prisma, 'tools') leaves name
    // 'tools'). The CI workflow re-seeds before the browser tests,
    // which select the category by its canonical label ('Tools'), so a
    // re-seed must restore the canonical display name instead of
    // leaving the colliding row untouched.
    await prisma.category.update({
      where: { slug: 'tools' },
      data: { name: 'tools' },
    });
    expect(await prisma.category.findUniqueOrThrow({ where: { slug: 'tools' } })).toMatchObject({
      name: 'tools',
    });

    await seed();
    expect(await prisma.category.findUniqueOrThrow({ where: { slug: 'tools' } })).toMatchObject({
      name: 'Tools',
    });
    expect(await countAll(prisma)).toEqual(before);
  });

  it('repairs the original 40-event seed twice and preserves unrelated history', async () => {
    process.env.DATABASE_URL = getTestDatabaseUrl();
    process.env.NODE_ENV = 'test';
    const { seed } = await import('../../prisma/seed');
    await seed();
    const current = await prisma.bookingEvent.findMany({ orderBy: { id: 'asc' } });
    const oldDate = new Date('2000-01-01T00:00:00Z');
    const legacy = current
      .flatMap((row) =>
        row.eventType === 'COMPLETED'
          ? [{ ...row, eventType: 'RETURN_CONFIRMED' as const }, row]
          : [row],
      )
      .map((row, i) => ({
        ...row,
        createdAt: oldDate,
        id: '33333333-3333-4333-8333-3333333333' + String(i + 1).padStart(2, '0'),
      }));
    expect(legacy).toHaveLength(40);
    await prisma.bookingEvent.deleteMany({ where: { id: { in: current.map((row) => row.id) } } });
    await prisma.bookingEvent.createMany({ data: legacy });
    const extra = await prisma.bookingEvent.create({
      data: {
        ...current[0],
        id: 'dddddddd-0000-4000-8000-000000000001',
        note: 'keep',
        createdAt: oldDate,
      },
    });
    const expected = legacy
      .filter((row) => row.eventType !== 'RETURN_CONFIRMED')
      .map((row, i) => ({ ...current[i], id: row.id }));
    for (let run = 0; run < 2; run++) {
      await seed();
      expect(await prisma.bookingEvent.findMany({ orderBy: { id: 'asc' } })).toEqual([
        ...expected,
        extra,
      ]);
    }
  });

  it('refuses to overwrite an edited demo event when refreshing timestamps', async () => {
    process.env.DATABASE_URL = getTestDatabaseUrl();
    process.env.NODE_ENV = 'test';
    const { seed } = await import('../../prisma/seed');
    await seed();
    const latest = await prisma.bookingEvent.findFirstOrThrow({ orderBy: { id: 'desc' } });
    await prisma.bookingEvent.update({ where: { id: latest.id }, data: { note: 'preserve me' } });
    const before = await prisma.bookingEvent.findMany({ orderBy: { id: 'asc' } });
    await expect(seed()).rejects.toThrow('unrecognized booking event');
    expect(await prisma.bookingEvent.findMany({ orderBy: { id: 'asc' } })).toEqual(before);
  });

  it('refuses to run in production', async () => {
    process.env.DATABASE_URL = getTestDatabaseUrl();
    const { seed } = await import('../../prisma/seed');
    const originalNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    await expect(seed()).rejects.toThrow('Refusing to seed in production');
    process.env.NODE_ENV = originalNodeEnv;
  });

  it('refuses to run when NODE_ENV is missing', async () => {
    process.env.DATABASE_URL = getTestDatabaseUrl();
    const { seed } = await import('../../prisma/seed');
    const originalNodeEnv = process.env.NODE_ENV;
    delete process.env.NODE_ENV;
    await expect(seed()).rejects.toThrow('Refusing to seed');
    process.env.NODE_ENV = originalNodeEnv;
  });

  it('refuses to run against a non-local database', async () => {
    const { seed } = await import('../../prisma/seed');
    const originalUrl = process.env.DATABASE_URL;
    const originalNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = 'postgresql://borrowbox:borrowbox@db.example.com:5432/borrowbox';
    await expect(seed()).rejects.toThrow('Refusing to seed');
    process.env.DATABASE_URL = originalUrl;
    process.env.NODE_ENV = originalNodeEnv;
  });

  it('keeps a consistent timeline and one event per transition', async () => {
    process.env.DATABASE_URL = getTestDatabaseUrl();
    process.env.NODE_ENV = 'test';
    const { seed } = await import('../../prisma/seed');
    await seed();

    // No approval/completion/cancellation predates the request.
    const outOfOrder = await prisma.$queryRaw<Array<{ count: bigint }>>`
      SELECT count(*) AS "count" FROM bookings
      WHERE approved_at < created_at OR completed_at < created_at
         OR completed_at < approved_at OR cancelled_at < created_at`;
    expect(Number(outOfOrder[0].count)).toBe(0);

    // Every booking's owner is its listing's owner.
    const mismatched = await prisma.$queryRaw<Array<{ count: bigint }>>`
      SELECT count(*) AS "count"
      FROM bookings b JOIN listings l ON l.id = b.listing_id
      WHERE b.owner_id <> l.owner_id`;
    expect(Number(mismatched[0].count)).toBe(0);

    // No transition is recorded twice (in particular the
    // RETURN_REQUESTED -> COMPLETED step of the completed bookings).
    const repeated = await prisma.$queryRaw<Array<{ count: bigint }>>`
      SELECT count(*) AS "count" FROM (
        SELECT booking_id, from_status, to_status FROM booking_events
        GROUP BY booking_id, from_status, to_status HAVING count(*) > 1
      ) AS duplicates`;
    expect(Number(repeated[0].count)).toBe(0);

    // Events are in chronological order and the last event's target
    // status is the booking's current status.
    const bookings = await prisma.booking.findMany({
      select: { id: true, status: true },
      orderBy: { createdAt: 'asc' },
    });
    for (const booking of bookings) {
      const events = await prisma.bookingEvent.findMany({
        where: { bookingId: booking.id },
        orderBy: { createdAt: 'asc' },
        select: { toStatus: true, createdAt: true },
      });
      expect(events.length).toBeGreaterThan(0);
      for (let i = 1; i < events.length; i++) {
        expect(events[i].createdAt.getTime()).toBeGreaterThanOrEqual(
          events[i - 1].createdAt.getTime(),
        );
      }
      expect(events[events.length - 1].toStatus).toBe(booking.status);
    }
  });
});

async function countAll(prisma: PrismaClient): Promise<Record<string, number>> {
  const counts = await Promise.all([
    prisma.user.count(),
    prisma.category.count(),
    prisma.listing.count(),
    prisma.listingImage.count(),
    prisma.availabilityBlock.count(),
    prisma.booking.count(),
    prisma.bookingEvent.count(),
    prisma.handover.count(),
    prisma.returnRecord.count(),
    prisma.conversation.count(),
    prisma.message.count(),
    prisma.notification.count(),
    prisma.review.count(),
    prisma.dispute.count(),
    prisma.report.count(),
    prisma.attachment.count(),
    prisma.auditLog.count(),
  ]);
  const keys = [
    'users',
    'categories',
    'listings',
    'listingImages',
    'availabilityBlocks',
    'bookings',
    'bookingEvents',
    'handovers',
    'returnRecords',
    'conversations',
    'messages',
    'notifications',
    'reviews',
    'disputes',
    'reports',
    'attachments',
    'auditLogs',
  ];
  return Object.fromEntries(keys.map((key, index) => [key, counts[index]]));
}
