import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import * as bcrypt from 'bcryptjs';
import {
  REPORTS_TEST_PREFIX,
  TestClient,
  cleanupTestUsers,
  createAuthTestApp,
  loginClient,
  grantAdminMfa,
  registerClient,
  testEmail,
  type AuthTestApp,
  type TestResponse,
} from './auth-test-utils';
import { runScopedPrefix } from './test-db-setup';

/**
 * Reports e2e (blueprint §5.8, §11.4).
 *
 * Runs against the development database (seeded demo data). Write
 * tests use their own users (reports-e2e- prefix), their own
 * listing per test, and clean up after themselves. Seed rows are
 * never modified. The moderator user is created directly in the
 * database (register only creates USER) and logged in through
 * the API, so its session is real.
 */

const RUN = randomUUID().slice(0, 8);
const PASSWORD = 'TestPassword123456';

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

interface E2EReport {
  id: string;
  reporterId: string;
  targetType: string;
  targetId: string;
  reason: string;
  description: string;
  status: string;
  assignedToId: string | null;
  createdAt: string;
  updatedAt: string;
}

interface E2EBookingBody {
  id: string;
  status: string;
  [key: string]: unknown;
}

function asReport(res: TestResponse): E2EReport {
  return res.body as unknown as E2EReport;
}

function asBooking(res: TestResponse): E2EBookingBody {
  return res.body as unknown as E2EBookingBody;
}

/** ISO date at noon UTC, `days` from now (negative = past). */
function isoDaysFromNow(days: number): string {
  const date = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  date.setUTCHours(12, 0, 0, 0);
  return date.toISOString();
}

function validRequestBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    startAt: isoDaysFromNow(3),
    endAt: isoDaysFromNow(6),
    acceptPickupRules: true,
    requestMessage: 'I would like to borrow this for the weekend.',
    ...overrides,
  };
}

describe('reports e2e', () => {
  let ctx: AuthTestApp;
  let owner: TestClient;
  let borrower: TestClient;
  let other: TestClient;
  let moderator: TestClient;
  let ownerId: string;
  let borrowerId: string;
  let categoryId: string;

  async function cleanupBookings(deleteUsers = false): Promise<void> {
    const listings = await ctx.prisma.listing.findMany({
      where: { owner: { email: { startsWith: runScopedPrefix(REPORTS_TEST_PREFIX) } } },
      select: { id: true },
    });
    const ids = listings.map((listing) => listing.id);
    const bookings = await ctx.prisma.booking.findMany({
      where: { listingId: { in: ids } },
      select: { id: true },
    });
    const bookingIds = bookings.map((booking) => booking.id);
    const reports = await ctx.prisma.report.findMany({
      where: { reporter: { email: { startsWith: runScopedPrefix(REPORTS_TEST_PREFIX) } } },
      select: { id: true },
    });
    const reportIds = reports.map((report) => report.id);
    await ctx.prisma.attachment.deleteMany({
      where: { targetType: 'REPORT', targetId: { in: reportIds } },
    });
    await ctx.prisma.report.deleteMany({ where: { id: { in: reportIds } } });
    await ctx.prisma.dispute.deleteMany({ where: { bookingId: { in: bookingIds } } });
    await ctx.prisma.booking.deleteMany({ where: { listingId: { in: ids } } });
    await ctx.prisma.listing.deleteMany({ where: { id: { in: ids } } });
    // Attachments reference their uploader with onDelete: Restrict, and
    // the polymorphic target has no database foreign key, so an evidence
    // row can outlive its report and then block user deletion forever
    // (the same orphan shape that blocked the handover spec's cleanup
    // during the Phase 8 gates runs). Before the final user cleanup,
    // remove every attachment uploaded by a test user of this spec.
    if (deleteUsers) {
      const orphaned = await ctx.prisma.attachment.findMany({
        where: { uploader: { email: { startsWith: runScopedPrefix(REPORTS_TEST_PREFIX) } } },
        select: { storageKey: true },
      });
      for (const row of orphaned) {
        await rm(join(process.cwd(), 'uploads', row.storageKey), { force: true }).catch(
          () => undefined,
        );
      }
      await ctx.prisma.attachment.deleteMany({
        where: { uploader: { email: { startsWith: runScopedPrefix(REPORTS_TEST_PREFIX) } } },
      });
      await cleanupTestUsers(ctx.prisma, REPORTS_TEST_PREFIX);
    }
  }

  async function createPublishedListing(client: TestClient): Promise<{ id: string }> {
    const createRes = await client.post('/api/v1/listings', {
      title: `Phase8 Test Item ${RUN}`,
      description: 'A test listing created by the Phase 8 reports e2e spec.',
      categoryId,
      condition: 'GOOD',
      lendingMode: 'FREE',
      pickupArea: 'Dhanmondi, Dhaka',
    });
    expect(createRes.status).toBe(201);
    const listing = createRes.body as unknown as { id: string };
    const publishRes = await client.post(`/api/v1/listings/${listing.id}/publish`, {});
    expect(publishRes.status).toBe(200);
    return listing;
  }

  async function reportOk(client: TestClient, body: Record<string, unknown>): Promise<E2EReport> {
    const res = await client.post('/api/v1/reports', body);
    expect(res.status).toBe(201);
    return asReport(res);
  }

  beforeAll(async () => {
    ctx = await createAuthTestApp();
    owner = await registerClient(
      ctx.server,
      testEmail(REPORTS_TEST_PREFIX),
      PASSWORD,
      'Reports Owner',
    );
    borrower = await registerClient(
      ctx.server,
      testEmail(REPORTS_TEST_PREFIX),
      PASSWORD,
      'Reports Borrower',
    );
    other = await registerClient(
      ctx.server,
      testEmail(REPORTS_TEST_PREFIX),
      PASSWORD,
      'Reports Other',
    );
    const moderatorEmail = testEmail(REPORTS_TEST_PREFIX);
    const moderatorRow = await ctx.prisma.user.create({
      data: {
        email: moderatorEmail,
        passwordHash: await bcrypt.hash(PASSWORD, 12),
        displayName: 'Reports Moderator',
        role: 'MODERATOR',
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
      },
    });
    moderator = await loginClient(ctx.server, moderatorEmail, PASSWORD);
    await grantAdminMfa(ctx.prisma, moderatorRow.id);
    const ownerMe = await owner.get('/api/v1/users/me');
    ownerId = (ownerMe.body as unknown as { id: string }).id;
    const borrowerMe = await borrower.get('/api/v1/users/me');
    borrowerId = (borrowerMe.body as unknown as { id: string }).id;
    const categories = await ctx.prisma.category.findMany({ select: { id: true }, take: 1 });
    categoryId = categories[0].id;
  });

  afterEach(async () => {
    await cleanupBookings(false);
  });

  afterAll(async () => {
    await cleanupBookings(true);
    await ctx.app.close();
  });

  beforeEach(() => {
    // The report-create limit (10/min/IP) is shared by every
    // report in this suite; reset it between cases so fixture
    // reports are not throttled.
    ctx.rateLimits.clear();
  });

  test('a user can report a listing and a user; a second open report on the same target is 409', async () => {
    const listing = await createPublishedListing(owner);
    const onListing = await reportOk(borrower, {
      targetType: 'LISTING',
      targetId: listing.id,
      reason: 'INACCURATE_LISTING',
      description: 'The description says it works, but it does not turn on.',
    });
    expect(onListing.status).toBe('OPEN');
    expect(onListing.reason).toBe('INACCURATE_LISTING');
    const duplicate = await borrower.post('/api/v1/reports', {
      targetType: 'LISTING',
      targetId: listing.id,
      reason: 'UNSAFE_ITEM',
      description: 'Also unsafe.',
    });
    expect(duplicate.status).toBe(409);
    expect((duplicate.body as { code: string }).code).toBe('REPORT_ALREADY_OPEN');
    // Another reporter on the same target is fine.
    const byOther = await reportOk(other, {
      targetType: 'LISTING',
      targetId: listing.id,
      reason: 'SCAM_SUSPICION',
      description: 'The price changed after I messaged.',
    });
    expect(byOther.status).toBe('OPEN');
    // A different target from the same reporter is fine.
    const onUser = await reportOk(borrower, {
      targetType: 'USER',
      targetId: ownerId,
      reason: 'HARASSMENT',
      description: 'Rude messages after I asked a question.',
    });
    expect(onUser.targetType).toBe('USER');
  });

  test('concurrent duplicate reports: one 201, one 409, one open row', async () => {
    const listing = await createPublishedListing(owner);
    const attempt = () =>
      borrower.post('/api/v1/reports', {
        targetType: 'LISTING',
        targetId: listing.id,
        reason: 'OTHER',
        description: 'Concurrent duplicate check.',
      });
    const results = await Promise.all([attempt(), attempt()]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const conflict = results.find((r) => r.status === 409);
    expect((conflict?.body as { code: string }).code).toBe('REPORT_ALREADY_OPEN');
    expect(
      await ctx.prisma.report.count({
        where: {
          reporterId: borrowerId,
          targetType: 'LISTING',
          targetId: listing.id,
          status: { in: ['OPEN', 'IN_REVIEW'] },
        },
      }),
    ).toBe(1);
  });

  test('report creation is rate-limited: the 11th report in a minute is 429, then allowed again after a reset', async () => {
    // Correction (review C, blueprint §12.5): 10 reports per
    // minute per IP. Each report needs its own target, or the
    // duplicate-report rule answers first.
    const listings: { id: string }[] = [];
    for (let i = 0; i < 11; i += 1) {
      listings.push(await createPublishedListing(owner));
    }
    for (let i = 0; i < 10; i += 1) {
      const res = await borrower.post('/api/v1/reports', {
        targetType: 'LISTING',
        targetId: listings[i].id,
        reason: 'INACCURATE_LISTING',
        description: `Report number ${i + 1} for the rate-limit check.`,
      });
      expect(res.status).toBe(201);
    }
    const limited = await borrower.post('/api/v1/reports', {
      targetType: 'LISTING',
      targetId: listings[10].id,
      reason: 'INACCURATE_LISTING',
      description: 'Report number 11 for the rate-limit check.',
    });
    expect(limited.status).toBe(429);
    expect((limited.body as { code?: string }).code).toBe('RATE_LIMITED');
    expect(limited.headers['retry-after']).toBeDefined();
    // After the window is cleared the same report goes through.
    ctx.rateLimits.clear();
    const again = await borrower.post('/api/v1/reports', {
      targetType: 'LISTING',
      targetId: listings[10].id,
      reason: 'INACCURATE_LISTING',
      description: 'Report 11, retried.',
    });
    expect(again.status).toBe(201);
  });

  test('reporting yourself is 400 and an unknown target is 404', async () => {
    const self = await borrower.post('/api/v1/reports', {
      targetType: 'USER',
      targetId: borrowerId,
      reason: 'OTHER',
      description: 'Reporting myself.',
    });
    expect(self.status).toBe(400);
    const unknown = await borrower.post('/api/v1/reports', {
      targetType: 'USER',
      targetId: randomUUID(),
      reason: 'OTHER',
      description: 'Nobody there.',
    });
    expect(unknown.status).toBe(404);
    const unknownListing = await borrower.post('/api/v1/reports', {
      targetType: 'LISTING',
      targetId: randomUUID(),
      reason: 'OTHER',
      description: 'No such listing.',
    });
    expect(unknownListing.status).toBe(404);
  });

  test('a booking and a message can be reported by a participant, not by a stranger', async () => {
    const listing = await createPublishedListing(owner);
    const requestRes = await borrower.post(
      `/api/v1/listings/${listing.id}/bookings`,
      validRequestBody(),
    );
    expect(requestRes.status).toBe(201);
    const booking = asBooking(requestRes);
    const onBooking = await reportOk(borrower, {
      targetType: 'BOOKING',
      targetId: booking.id,
      reason: 'SUSPICIOUS_BEHAVIOUR',
      description: 'The owner asked me to pay outside the app.',
    });
    expect(onBooking.targetType).toBe('BOOKING');
    const strangerBooking = await other.post('/api/v1/reports', {
      targetType: 'BOOKING',
      targetId: booking.id,
      reason: 'OTHER',
      description: 'I cannot see this booking.',
    });
    expect(strangerBooking.status).toBe(404);
    const messageRes = await borrower.post(`/api/v1/bookings/${booking.id}/messages`, {
      body: 'Hello, is the item still available?',
    });
    expect(messageRes.status).toBe(201);
    const messageId = (messageRes.body as unknown as { id: string }).id;
    const onMessage = await reportOk(owner, {
      targetType: 'MESSAGE',
      targetId: messageId,
      reason: 'HARASSMENT',
      description: 'Abusive message.',
    });
    expect(onMessage.targetType).toBe('MESSAGE');
    const strangerMessage = await other.post('/api/v1/reports', {
      targetType: 'MESSAGE',
      targetId: messageId,
      reason: 'OTHER',
      description: 'I cannot see this message.',
    });
    expect(strangerMessage.status).toBe(404);
  });

  test('validation rejects a bad reason, a missing description and a bad target type', async () => {
    const listing = await createPublishedListing(owner);
    const badReason = await borrower.post('/api/v1/reports', {
      targetType: 'LISTING',
      targetId: listing.id,
      reason: 'NOT_A_REASON',
      description: 'Bad reason.',
    });
    expect(badReason.status).toBe(400);
    const noDescription = await borrower.post('/api/v1/reports', {
      targetType: 'LISTING',
      targetId: listing.id,
      reason: 'OTHER',
      description: '   ',
    });
    expect(noDescription.status).toBe(400);
    const badTarget = await borrower.post('/api/v1/reports', {
      targetType: 'DISPUTE',
      targetId: randomUUID(),
      reason: 'OTHER',
      description: 'Disputes are not reportable targets.',
    });
    expect(badTarget.status).toBe(400);
    const count = await ctx.prisma.report.count({
      where: { reporterId: borrowerId, targetId: listing.id },
    });
    expect(count).toBe(0);
  });

  test('a guest gets 401 when reporting', async () => {
    const guest = new TestClient(ctx.server);
    const res = await guest.post('/api/v1/reports', {
      targetType: 'USER',
      targetId: ownerId,
      reason: 'OTHER',
      description: 'Guest report.',
    });
    expect(res.status).toBe(401);
  });

  test('report evidence is private: the reporter and staff can fetch it, a stranger cannot', async () => {
    const listing = await createPublishedListing(owner);
    const report = await reportOk(borrower, {
      targetType: 'LISTING',
      targetId: listing.id,
      reason: 'UNSAFE_ITEM',
      description: 'Cracked casing with exposed wiring.',
    });
    const upload = await borrower.attachFile(
      `/api/v1/reports/${report.id}/evidence`,
      PNG_1X1,
      'evidence.png',
    );
    expect(upload.status).toBe(201);
    const attachmentId = (upload.body as unknown as { id: string }).id;
    const asReporter = await borrower.get(`/api/v1/reports/${report.id}/evidence/${attachmentId}`);
    expect(asReporter.status).toBe(200);
    expect(asReporter.headers['content-type']).toContain('image/png');
    expect(asReporter.headers['cache-control']).toBe('private, no-store');
    expect((asReporter.body as unknown as Buffer).length).toBeGreaterThan(0);
    const asModerator = await moderator.get(
      `/api/v1/reports/${report.id}/evidence/${attachmentId}`,
    );
    expect(asModerator.status).toBe(200);
    const asStranger = await other.get(`/api/v1/reports/${report.id}/evidence/${attachmentId}`);
    expect(asStranger.status).toBe(404);
    const asGuest = await new TestClient(ctx.server).get(
      `/api/v1/reports/${report.id}/evidence/${attachmentId}`,
    );
    expect(asGuest.status).toBe(401);
    // PNG bytes named .jpg: the declared type disagrees with
    // the detected signature (correction C, blueprint §12.4).
    const mismatched = await borrower.attachFile(
      `/api/v1/reports/${report.id}/evidence`,
      PNG_1X1,
      'evidence.jpg',
    );
    expect(mismatched.status).toBe(400);
    expect(mismatched.body.code).toBe('INVALID_IMAGE');
    // A stranger cannot upload evidence to someone else's report.
    const strangerUpload = await other.attachFile(
      `/api/v1/reports/${report.id}/evidence`,
      PNG_1X1,
      'evidence.png',
    );
    expect(strangerUpload.status).toBe(404);
  });

  test('evidence upload rejects a non-image file', async () => {
    const listing = await createPublishedListing(owner);
    const report = await reportOk(borrower, {
      targetType: 'LISTING',
      targetId: listing.id,
      reason: 'OTHER',
      description: 'Evidence test.',
    });
    const bad = await borrower.attachFile(
      `/api/v1/reports/${report.id}/evidence`,
      Buffer.from('not an image at all'),
      'notes.txt',
    );
    expect(bad.status).toBe(400);
    const count = await ctx.prisma.attachment.count({
      where: { targetType: 'REPORT', targetId: report.id },
    });
    expect(count).toBe(0);
  });
});
