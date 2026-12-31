import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import * as bcrypt from 'bcryptjs';
import { SessionService } from '../src/auth/session.service';
import {
  ADMIN_TEST_PREFIX,
  TestClient,
  cleanupTestUsers,
  createAuthTestApp,
  grantAdminMfa,
  loginClient,
  registerClient,
  testEmail,
  type AuthTestApp,
  type TestResponse,
} from './auth-test-utils';
import { runScopedPrefix, testRunId } from './test-db-setup';

/**
 * Admin and moderation e2e (blueprint §5.8, §6, §11.5, §14).
 *
 * Runs against the development database (seeded demo data). Write
 * tests use their own users (admin-e2e- prefix), their own
 * listing per test, and clean up after themselves. Seed rows are
 * never modified. Moderator and admin users are created directly
 * in the database (register only creates USER) and logged in
 * through the API, so their sessions are real.
 */

const RUN = randomUUID().slice(0, 8);
const PASSWORD = 'TestPassword123456';

// 1x1 transparent PNG, for evidence uploads.
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

interface E2EBookingBody {
  id: string;
  status: string;
  [key: string]: unknown;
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

describe('admin e2e', () => {
  let ctx: AuthTestApp;
  let owner: TestClient;
  let borrower: TestClient;
  let other: TestClient;
  let limited: TestClient;
  let moderator: TestClient;
  let admin: TestClient;
  let borrowerId: string;
  let otherId: string;
  let limitedId: string;
  let adminId: string;
  let moderatorId: string;
  let admin2Id: string;
  let categoryId: string;

  async function cleanupBookings(deleteUsers = false): Promise<void> {
    const listings = await ctx.prisma.listing.findMany({
      where: { owner: { email: { startsWith: runScopedPrefix(ADMIN_TEST_PREFIX) } } },
      select: { id: true },
    });
    const ids = listings.map((listing) => listing.id);
    const bookings = await ctx.prisma.booking.findMany({
      where: { listingId: { in: ids } },
      select: { id: true },
    });
    const bookingIds = bookings.map((booking) => booking.id);
    await ctx.prisma.review.deleteMany({ where: { bookingId: { in: bookingIds } } });
    await ctx.prisma.dispute.deleteMany({ where: { bookingId: { in: bookingIds } } });
    await ctx.prisma.booking.deleteMany({ where: { listingId: { in: ids } } });
    await ctx.prisma.listing.deleteMany({ where: { id: { in: ids } } });
    // Reports filed by test users, and categories created by tests.
    const reports = await ctx.prisma.report.findMany({
      where: { reporter: { email: { startsWith: runScopedPrefix(ADMIN_TEST_PREFIX) } } },
      select: { id: true },
    });
    await ctx.prisma.attachment.deleteMany({
      where: { targetType: 'REPORT', targetId: { in: reports.map((r) => r.id) } },
    });
    await ctx.prisma.report.deleteMany({ where: { id: { in: reports.map((r) => r.id) } } });
    await ctx.prisma.category.deleteMany({
      where: { slug: { startsWith: runScopedPrefix('admin-e2e-') } },
    });
    // Attachments reference their uploader with onDelete:
    // Restrict, so booking evidence uploaded by a test user
    // would block user deletion forever. Remove every
    // attachment uploaded by a test user of this spec (and
    // its file) before the final user cleanup.
    if (deleteUsers) {
      const orphaned = await ctx.prisma.attachment.findMany({
        where: { uploader: { email: { startsWith: runScopedPrefix(ADMIN_TEST_PREFIX) } } },
        select: { storageKey: true },
      });
      for (const row of orphaned) {
        await rm(join(process.cwd(), 'uploads', row.storageKey), { force: true }).catch(
          () => undefined,
        );
      }
      await ctx.prisma.attachment.deleteMany({
        where: { uploader: { email: { startsWith: runScopedPrefix(ADMIN_TEST_PREFIX) } } },
      });
      await cleanupTestUsers(ctx.prisma, ADMIN_TEST_PREFIX);
    }
  }

  async function createPublishedListing(client: TestClient): Promise<{ id: string }> {
    const createRes = await client.post('/api/v1/listings', {
      title: `Phase8 Test Item ${RUN}`,
      description: 'A test listing created by the Phase 8 admin e2e spec.',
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

  /** Drive a fresh booking to ACTIVE and open a dispute on it. */
  async function createDisputedBooking(): Promise<{ bookingId: string; disputeId: string }> {
    const listing = await createPublishedListing(owner);
    const requestRes = await borrower.post(
      `/api/v1/listings/${listing.id}/bookings`,
      validRequestBody(),
    );
    expect(requestRes.status).toBe(201);
    const booking = asBooking(requestRes);
    expect((await owner.post(`/api/v1/bookings/${booking.id}/approve`, {})).status).toBe(200);
    expect(
      (
        await owner.post(`/api/v1/bookings/${booking.id}/ready-for-pickup`, {
          conditionNotes: 'OK.',
        })
      ).status,
    ).toBe(200);
    expect(
      (await borrower.post(`/api/v1/bookings/${booking.id}/confirm-pickup`, { note: 'OK.' }))
        .status,
    ).toBe(200);
    const disputeRes = await borrower.post(`/api/v1/bookings/${booking.id}/disputes`, {
      reason: 'Item arrived damaged',
      description: 'A crack on the side that was not in the photos.',
    });
    expect(disputeRes.status).toBe(201);
    expect(asBooking(disputeRes).status).toBe('DISPUTED');
    const dispute = await ctx.prisma.dispute.findFirst({
      where: { bookingId: booking.id, status: 'OPEN' },
    });
    expect(dispute).not.toBeNull();
    return { bookingId: booking.id, disputeId: dispute!.id };
  }

  async function getBookingAs(client: TestClient, bookingId: string): Promise<E2EBookingBody> {
    const res = await client.get(`/api/v1/bookings/${bookingId}`);
    expect(res.status).toBe(200);
    return asBooking(res);
  }

  /**
   * Staff users cannot be registered through the API (register
   * only creates USER), so their rows are created directly in
   * the DB. Their sessions are created the same way, through
   * SessionService, instead of the login endpoint: the login
   * rate limit is 5 attempts per 15 minutes per IP, and this
   * spec already spends that budget proving LIMITED/SUSPENDED
   * login behaviour. The session is real (hashed token row +
   * cookies), just not obtained through /auth/login.
   */
  async function loginAsStaff(userId: string): Promise<TestClient> {
    const sessions = ctx.app.get(SessionService);
    const created = await sessions.create(userId, {});
    const client = new TestClient(ctx.server);
    client.setCookie('borrowbox_session', created.rawToken);
    client.setCookie('borrowbox_csrf', created.rawCsrfToken);
    return client;
  }

  async function createStaffUser(
    role: 'MODERATOR' | 'ADMIN',
    displayName: string,
  ): Promise<{ client: TestClient; id: string; email: string }> {
    const email = testEmail(ADMIN_TEST_PREFIX);
    const created = await ctx.prisma.user.create({
      data: {
        email,
        passwordHash: await bcrypt.hash(PASSWORD, 12),
        displayName,
        role,
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
      },
    });
    const client = await loginAsStaff(created.id);
    await grantAdminMfa(ctx.prisma, created.id);
    return { client, id: created.id, email };
  }

  beforeAll(async () => {
    ctx = await createAuthTestApp();
    owner = await registerClient(ctx.server, testEmail(ADMIN_TEST_PREFIX), PASSWORD, 'Admin Owner');
    borrower = await registerClient(
      ctx.server,
      testEmail(ADMIN_TEST_PREFIX),
      PASSWORD,
      'Admin Borrower',
    );
    other = await registerClient(ctx.server, testEmail(ADMIN_TEST_PREFIX), PASSWORD, 'Admin Other');
    limited = await registerClient(
      ctx.server,
      testEmail(ADMIN_TEST_PREFIX),
      PASSWORD,
      'Admin Limited',
    );
    const mod = await createStaffUser('MODERATOR', 'Admin Moderator');
    moderator = mod.client;
    moderatorId = mod.id;
    const adm = await createStaffUser('ADMIN', 'Admin Admin');
    admin = adm.client;
    adminId = adm.id;
    const adm2 = await createStaffUser('ADMIN', 'Admin Second');
    admin2Id = adm2.id;
    const borrowerMe = await borrower.get('/api/v1/users/me');
    borrowerId = (borrowerMe.body as unknown as { id: string }).id;
    const otherMe = await other.get('/api/v1/users/me');
    otherId = (otherMe.body as unknown as { id: string }).id;
    const limitedMe = await limited.get('/api/v1/users/me');
    limitedId = (limitedMe.body as unknown as { id: string }).id;
    const categories = await ctx.prisma.category.findMany({ select: { id: true }, take: 1 });
    categoryId = categories[0].id;
  });

  beforeEach(() => {
    // The login budget (5/15min/IP) is shared by every login in
    // this suite; reset it between cases so fixture logins (e.g.
    // re-logging in after a role change) are not throttled.
    // No test in this spec asserts the login budget itself.
    ctx.rateLimits.clear();
  });

  afterEach(async () => {
    await cleanupBookings(false);
  });

  afterAll(async () => {
    await cleanupBookings(true);
    await ctx.app.close();
  });

  test('an ordinary user gets 403 on every admin route, a guest gets 401', async () => {
    const guest = new TestClient(ctx.server);
    const routes = [
      ['get', '/api/v1/admin/dashboard'],
      ['get', '/api/v1/admin/reports'],
      ['get', '/api/v1/admin/users'],
      ['get', '/api/v1/admin/listings'],
      ['get', '/api/v1/admin/disputes'],
      ['get', '/api/v1/admin/reviews'],
      ['get', '/api/v1/admin/categories'],
      ['get', '/api/v1/admin/audit-logs'],
    ] as const;
    for (const [method, path] of routes) {
      const asUser = method === 'get' ? await other.get(path) : await other.post(path, {});
      expect(asUser.status).toBe(403);
      const asGuest = method === 'get' ? await guest.get(path) : await guest.post(path, {});
      expect(asGuest.status).toBe(401);
    }
    const id = randomUUID();
    const writeRoutes = [
      () => other.patch(`/api/v1/admin/reports/${id}`, { status: 'IN_REVIEW' }),
      () => other.patch(`/api/v1/admin/users/${id}/status`, { status: 'SUSPENDED', reason: 'x' }),
      () => other.patch(`/api/v1/admin/users/${id}/role`, { role: 'MODERATOR', reason: 'x' }),
      () => other.post(`/api/v1/admin/users/${id}/warn`, { reason: 'x' }),
      () => other.patch(`/api/v1/admin/listings/${id}/moderation`, { action: 'HIDE', reason: 'x' }),
      () =>
        other.patch(`/api/v1/admin/disputes/${id}`, {
          resolution: 'UNRESOLVED',
          resolutionNote: 'x',
        }),
      () => other.patch(`/api/v1/admin/reviews/${id}`, { status: 'APPROVED' }),
      () => other.post('/api/v1/admin/categories', { name: 'X', slug: 'x' }),
      () => other.patch(`/api/v1/admin/categories/${id}`, { name: 'X' }),
    ];
    for (const call of writeRoutes) {
      expect((await call()).status).toBe(403);
    }
  });

  test('a moderator moderates queues and restricts ordinary users, but not roles, categories or audit logs', async () => {
    // Moderator CAN use the dashboard, reports, listings, disputes and reviews queues.
    expect((await moderator.get('/api/v1/admin/dashboard')).status).toBe(200);
    expect((await moderator.get('/api/v1/admin/reports')).status).toBe(200);
    expect((await moderator.get('/api/v1/admin/listings')).status).toBe(200);
    expect((await moderator.get('/api/v1/admin/disputes')).status).toBe(200);
    expect((await moderator.get('/api/v1/admin/reviews')).status).toBe(200);
    // Blueprint §3: moderators restrict/suspend ordinary
    // accounts within their scope, with an audit row.
    expect((await moderator.get('/api/v1/admin/users')).status).toBe(200);
    const auditBefore = await ctx.prisma.auditLog.count({
      where: { actorId: moderatorId, targetId: borrowerId },
    });
    expect(
      (
        await moderator.patch(`/api/v1/admin/users/${borrowerId}/status`, {
          status: 'LIMITED',
          reason: 'Repeated late returns.',
        })
      ).status,
    ).toBe(200);
    expect((await ctx.prisma.user.findUniqueOrThrow({ where: { id: borrowerId } })).status).toBe(
      'LIMITED',
    );
    expect(
      (
        await moderator.patch(`/api/v1/admin/users/${borrowerId}/status`, {
          status: 'ACTIVE',
          reason: 'Restriction lifted after review.',
        })
      ).status,
    ).toBe(200);
    expect(
      await ctx.prisma.auditLog.count({
        where: { actorId: moderatorId, targetId: borrowerId },
      }),
    ).toBe(auditBefore + 2);
    // Staff accounts are out of moderator scope: not another
    // moderator, not an admin, not themselves.
    for (const targetId of [moderatorId, adminId]) {
      expect(
        (
          await moderator.patch(`/api/v1/admin/users/${targetId}/status`, {
            status: 'LIMITED',
            reason: 'x',
          })
        ).status,
      ).toBe(403);
    }
    // Moderator CANNOT use admin-only routes.
    expect((await moderator.get('/api/v1/admin/categories')).status).toBe(403);
    expect((await moderator.get('/api/v1/admin/audit-logs')).status).toBe(403);
    expect(
      (
        await moderator.patch(`/api/v1/admin/users/${borrowerId}/role`, {
          role: 'MODERATOR',
          reason: 'x',
        })
      ).status,
    ).toBe(403);
    expect(
      (await moderator.post('/api/v1/admin/categories', { name: 'X', slug: 'x' })).status,
    ).toBe(403);
  });

  test('a moderator can warn a user: the user is notified and one audit row is written', async () => {
    const auditBefore = await ctx.prisma.auditLog.count({ where: { targetId: otherId } });
    const notificationsBefore = await ctx.prisma.notification.count({ where: { userId: otherId } });
    const res = await moderator.post(`/api/v1/admin/users/${otherId}/warn`, {
      reason: 'Please keep messages polite.',
    });
    expect(res.status).toBe(201);
    const auditAfter = await ctx.prisma.auditLog.count({ where: { targetId: otherId } });
    expect(auditAfter - auditBefore).toBe(1);
    const warning = await ctx.prisma.notification.findFirst({
      where: { userId: otherId, type: 'ACCOUNT_WARNING' },
      orderBy: { createdAt: 'desc' },
    });
    expect(warning).not.toBeNull();
    expect(warning!.title).toBe('Warning from BorrowBox');
    expect(warning!.body).toBe('Please keep messages polite.');
    expect(await ctx.prisma.notification.count({ where: { userId: otherId } })).toBe(
      notificationsBefore + 1,
    );
  });

  test('a LIMITED user can log in and read, but every write is 409', async () => {
    const setLimited = await admin.patch(`/api/v1/admin/users/${limitedId}/status`, {
      status: 'LIMITED',
      reason: 'First warning: late returns.',
    });
    expect(setLimited.status).toBe(200);
    // Fresh login still works for a LIMITED user.
    const limitedRow = await ctx.prisma.user.findUnique({ where: { id: limitedId } });
    expect(limitedRow?.status).toBe('LIMITED');
    // loginClient throws unless the login succeeds (200).
    await loginClient(ctx.server, limitedRow!.email, PASSWORD);
    // Reads work.
    expect((await limited.get('/api/v1/listings')).status).toBe(200);
    expect((await limited.get('/api/v1/users/me')).status).toBe(200);
    // Writes are 409.
    const listing = await limited.post('/api/v1/listings', {
      title: 'Limited user listing',
      description: 'This listing should be refused for a limited user.',
      categoryId,
      condition: 'GOOD',
      lendingMode: 'FREE',
      pickupArea: 'Dhanmondi, Dhaka',
    });
    expect(listing.status).toBe(409);
    expect((listing.body as { code: string }).code).toBe('ACCOUNT_NOT_ACTIVE');
    const ownListing = await createPublishedListing(owner);
    const booking = await limited.post(
      `/api/v1/listings/${ownListing.id}/bookings`,
      validRequestBody(),
    );
    expect(booking.status).toBe(409);
    const message = await limited.post(`/api/v1/bookings/${randomUUID()}/messages`, { body: 'hi' });
    expect([404, 409]).toContain(message.status);
    // Restore to ACTIVE for the other tests.
    const restore = await admin.patch(`/api/v1/admin/users/${limitedId}/status`, {
      status: 'ACTIVE',
      reason: 'Warning period over.',
    });
    expect(restore.status).toBe(200);
  });

  test('suspending a user kills their live session and blocks login; restoring works', async () => {
    expect((await borrower.get('/api/v1/users/me')).status).toBe(200);
    const suspend = await admin.patch(`/api/v1/admin/users/${borrowerId}/status`, {
      status: 'SUSPENDED',
      reason: 'Confirmed scam report.',
    });
    expect(suspend.status).toBe(200);
    // The borrower's existing session is dead immediately.
    expect((await borrower.get('/api/v1/users/me')).status).toBe(401);
    // And a fresh login is refused.
    const borrowerRow = await ctx.prisma.user.findUnique({ where: { id: borrowerId } });
    const guestLogin = new TestClient(ctx.server);
    await guestLogin.get('/api/v1/health/live');
    const loginRes = await guestLogin.post('/api/v1/auth/login', {
      email: borrowerRow!.email,
      password: PASSWORD,
    });
    expect(loginRes.status).toBe(401);
    // Restore: the borrower can log in again with a fresh session.
    const restore = await admin.patch(`/api/v1/admin/users/${borrowerId}/status`, {
      status: 'ACTIVE',
      reason: 'Report was a misunderstanding.',
    });
    expect(restore.status).toBe(200);
    borrower = await loginClient(ctx.server, borrowerRow!.email, PASSWORD);
    expect((await borrower.get('/api/v1/users/me')).status).toBe(200);
  });

  test('an admin cannot change their own status or role, or another admin', async () => {
    expect(
      (
        await admin.patch(`/api/v1/admin/users/${adminId}/status`, {
          status: 'SUSPENDED',
          reason: 'x',
        })
      ).status,
    ).toBe(403);
    expect(
      (await admin.patch(`/api/v1/admin/users/${adminId}/role`, { role: 'USER', reason: 'x' }))
        .status,
    ).toBe(403);
    expect(
      (
        await admin.patch(`/api/v1/admin/users/${admin2Id}/status`, {
          status: 'SUSPENDED',
          reason: 'x',
        })
      ).status,
    ).toBe(403);
    expect(
      (await admin.patch(`/api/v1/admin/users/${admin2Id}/role`, { role: 'USER', reason: 'x' }))
        .status,
    ).toBe(403);
  });

  test('role changes take effect on the next request, after re-login', async () => {
    const promote = await admin.patch(`/api/v1/admin/users/${otherId}/role`, {
      role: 'MODERATOR',
      reason: 'Trusted community member.',
    });
    expect(promote.status).toBe(200);
    // Correction (review C): a role change revokes the target's
    // sessions, so the old session must not silently inherit the
    // new privileges — the user logs in again to use them.
    expect((await other.get('/api/v1/admin/dashboard')).status).toBe(401);
    const otherRow = await ctx.prisma.user.findUnique({
      where: { id: otherId },
      select: { email: true },
    });
    other = await loginClient(ctx.server, otherRow!.email, PASSWORD);
    // Staff tools require MFA; a freshly promoted moderator is
    // gated until enrollment, then works.
    expect((await other.get('/api/v1/admin/dashboard')).status).toBe(403);
    await grantAdminMfa(ctx.prisma, otherId);
    expect((await other.get('/api/v1/admin/dashboard')).status).toBe(200);
    // Demote back so later tests see `other` as an ordinary user.
    const demote = await admin.patch(`/api/v1/admin/users/${otherId}/role`, {
      role: 'USER',
      reason: 'Trial period over.',
    });
    expect(demote.status).toBe(200);
    expect((await other.get('/api/v1/admin/dashboard')).status).toBe(401);
    other = await loginClient(ctx.server, otherRow!.email, PASSWORD);
    expect((await other.get('/api/v1/admin/dashboard')).status).toBe(403);
  });

  test('role changes need a recent login: a stale admin session gets 403 REAUTH_REQUIRED', async () => {
    // Backdate the admin session's last password proof past
    // the 15-minute window.
    const session = await ctx.prisma.session.findFirst({
      where: { userId: adminId, revokedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    expect(session).not.toBeNull();
    await ctx.prisma.session.update({
      where: { id: session!.id },
      data: { authenticatedAt: new Date(Date.now() - 16 * 60 * 1000) },
    });
    const stale = await admin.patch(`/api/v1/admin/users/${otherId}/role`, {
      role: 'MODERATOR',
      reason: 'Stale session attempt.',
    });
    expect(stale.status).toBe(403);
    expect((stale.body as { code?: string }).code).toBe('REAUTH_REQUIRED');
    // After a fresh login the same change works.
    const adminRow = await ctx.prisma.user.findUnique({
      where: { id: adminId },
      select: { email: true },
    });
    admin = await loginClient(ctx.server, adminRow!.email, PASSWORD);
    await grantAdminMfa(ctx.prisma, adminId);
    const fresh = await admin.patch(`/api/v1/admin/users/${otherId}/role`, {
      role: 'MODERATOR',
      reason: 'Trusted community member.',
    });
    expect(fresh.status).toBe(200);
    // Clean up: demote back and re-login the demoted user.
    const demote = await admin.patch(`/api/v1/admin/users/${otherId}/role`, {
      role: 'USER',
      reason: 'Trial period over.',
    });
    expect(demote.status).toBe(200);
    const otherRow = await ctx.prisma.user.findUnique({
      where: { id: otherId },
      select: { email: true },
    });
    other = await loginClient(ctx.server, otherRow!.email, PASSWORD);
  });

  test('dispute resolutions are terminal: finding and booking outcome are separate, explicit choices', async () => {
    // Correction (review A3): every resolution ends the booking
    // (COMPLETED or CANCELLED). The finding alone determines the
    // outcome for four resolutions; NO_VIOLATION needs an
    // explicit staff choice — the booking is never silently
    // restored to a live state.
    const cases: {
      resolution: string;
      bookingOutcome: string;
      note: string;
      expected: string;
      summary: string;
    }[] = [
      {
        resolution: 'RESOLVED_RETURNED',
        bookingOutcome: 'COMPLETED',
        note: 'Item returned in good order.',
        expected: 'COMPLETED',
        summary: 'Resolved — resolved — the item was returned',
      },
      {
        resolution: 'RESOLVED_COMPENSATION_OFF_PLATFORM',
        bookingOutcome: 'COMPLETED',
        note: 'Parties agreed a repair payment off-platform.',
        expected: 'COMPLETED',
        summary: 'Resolved — resolved — compensation agreed off-platform',
      },
      {
        resolution: 'NO_VIOLATION',
        bookingOutcome: 'COMPLETED',
        note: 'The crack was pre-existing wear; booking completed.',
        expected: 'COMPLETED',
        summary: 'Resolved — resolved — no violation found',
      },
      {
        resolution: 'NO_VIOLATION',
        bookingOutcome: 'CANCELLED',
        note: 'No violation, but the parties agreed to cancel.',
        expected: 'CANCELLED',
        summary: 'Resolved — resolved — no violation found',
      },
      {
        resolution: 'ACCOUNT_ACTION',
        bookingOutcome: 'CANCELLED',
        note: 'Owner account restricted separately.',
        expected: 'CANCELLED',
        summary: 'Resolved — resolved — account action taken',
      },
      {
        resolution: 'UNRESOLVED',
        bookingOutcome: 'CANCELLED',
        note: 'Parties could not agree.',
        expected: 'CANCELLED',
        summary: 'Resolved — closed as unresolved',
      },
    ];
    for (const { resolution, bookingOutcome, note, expected, summary } of cases) {
      const { bookingId, disputeId } = await createDisputedBooking();
      const auditBefore = await ctx.prisma.auditLog.count({ where: { targetId: disputeId } });
      const res = await moderator.patch(`/api/v1/admin/disputes/${disputeId}`, {
        resolution,
        bookingOutcome,
        resolutionNote: note,
      });
      expect(res.status).toBe(200);
      expect((res.body as { resolution: string }).resolution).toBe(resolution);
      const booking = await getBookingAs(owner, bookingId);
      expect(booking.status).toBe(expected);
      const dispute = await ctx.prisma.dispute.findUnique({ where: { id: disputeId } });
      expect(dispute?.status).toBe('RESOLVED');
      expect(dispute?.resolution).toBe(resolution);
      expect(dispute?.resolvedById).not.toBeNull();
      // The staff note stays staff-only on the dispute row.
      expect(dispute?.resolutionNote).toBe(note);
      // completedAt/cancelledAt match the terminal outcome.
      const stored = await ctx.prisma.booking.findUnique({ where: { id: bookingId } });
      expect(stored?.completedAt).toEqual(expected === 'COMPLETED' ? expect.any(Date) : null);
      expect(stored?.cancelledAt).toEqual(expected === 'CANCELLED' ? expect.any(Date) : null);
      // Exactly one audit row for the resolution, and a
      // DISPUTE_RESOLVED event with the right toStatus and the
      // participant-facing summary — never the staff note.
      const auditAfter = await ctx.prisma.auditLog.count({ where: { targetId: disputeId } });
      expect(auditAfter - auditBefore).toBe(1);
      const event = await ctx.prisma.bookingEvent.findFirst({
        where: { bookingId, eventType: 'DISPUTE_RESOLVED' },
        orderBy: { createdAt: 'desc' },
      });
      expect(event?.toStatus).toBe(expected);
      expect(event?.note).toBe(summary);
      // Both participants were notified.
      const notified = await ctx.prisma.notification.count({
        where: { targetId: bookingId, type: 'DISPUTE_UPDATED', title: 'Your dispute was resolved' },
      });
      expect(notified).toBe(2);
      // A resolved dispute cannot be resolved again.
      const again = await moderator.patch(`/api/v1/admin/disputes/${disputeId}`, {
        resolution: 'UNRESOLVED',
        bookingOutcome: 'CANCELLED',
        resolutionNote: 'Second try.',
      });
      expect(again.status).toBe(409);
    }
  });

  test('dispute resolutions refuse a booking outcome the finding does not allow', async () => {
    const mismatches: { resolution: string; bookingOutcome: string }[] = [
      { resolution: 'RESOLVED_RETURNED', bookingOutcome: 'CANCELLED' },
      { resolution: 'RESOLVED_COMPENSATION_OFF_PLATFORM', bookingOutcome: 'CANCELLED' },
      { resolution: 'ACCOUNT_ACTION', bookingOutcome: 'COMPLETED' },
      { resolution: 'UNRESOLVED', bookingOutcome: 'COMPLETED' },
    ];
    for (const mismatch of mismatches) {
      const { bookingId, disputeId } = await createDisputedBooking();
      const res = await moderator.patch(`/api/v1/admin/disputes/${disputeId}`, {
        ...mismatch,
        resolutionNote: 'Mismatched outcome.',
      });
      expect(res.status).toBe(400);
      expect((res.body as { code?: string }).code).toBe('VALIDATION_ERROR');
      const booking = await getBookingAs(owner, bookingId);
      expect(booking.status).toBe('DISPUTED');
      const dispute = await ctx.prisma.dispute.findUnique({ where: { id: disputeId } });
      expect(dispute?.status).toBe('OPEN');
    }
    // A missing booking outcome is refused too.
    const { disputeId } = await createDisputedBooking();
    const missing = await moderator.patch(`/api/v1/admin/disputes/${disputeId}`, {
      resolution: 'NO_VIOLATION',
      resolutionNote: 'No outcome given.',
    });
    expect(missing.status).toBe(400);
  });

  test('simultaneous dispute resolutions leave exactly one resolved outcome', async () => {
    const { bookingId, disputeId } = await createDisputedBooking();
    const results = await Promise.allSettled([
      moderator.patch(`/api/v1/admin/disputes/${disputeId}`, {
        resolution: 'RESOLVED_RETURNED',
        bookingOutcome: 'COMPLETED',
        resolutionNote: 'First resolution.',
      }),
      moderator.patch(`/api/v1/admin/disputes/${disputeId}`, {
        resolution: 'UNRESOLVED',
        bookingOutcome: 'CANCELLED',
        resolutionNote: 'Second resolution.',
      }),
    ]);
    const statuses = results.map((result) =>
      result.status === 'fulfilled' ? result.value.status : 'rejected',
    );
    expect(statuses.sort()).toEqual([200, 409]);
    const dispute = await ctx.prisma.dispute.findUnique({ where: { id: disputeId } });
    expect(dispute?.status).toBe('RESOLVED');
    expect(
      await ctx.prisma.bookingEvent.count({
        where: { bookingId, eventType: 'DISPUTE_RESOLVED' },
      }),
    ).toBe(1);
    expect(await ctx.prisma.auditLog.count({ where: { targetId: disputeId } })).toBe(1);
    const booking = await getBookingAs(owner, bookingId);
    expect(booking.status).toBe(
      dispute?.resolution === 'RESOLVED_RETURNED' ? 'COMPLETED' : 'CANCELLED',
    );
  });

  test('staff case views show the report target, evidence and audit the access', async () => {
    const listing = await createPublishedListing(owner);
    const reportRes = await borrower.post('/api/v1/reports', {
      targetType: 'LISTING',
      targetId: listing.id,
      reason: 'INACCURATE_LISTING',
      description: 'Description does not match the item.',
    });
    expect(reportRes.status).toBe(201);
    const reportId = (reportRes.body as { id: string }).id;
    const upload = await borrower.attachFile(
      `/api/v1/reports/${reportId}/evidence`,
      PNG_1X1,
      'evidence.png',
    );
    expect(upload.status).toBe(201);
    const attachmentId = (upload.body as { id: string }).id;

    const auditBefore = await ctx.prisma.auditLog.count({
      where: { targetType: 'REPORT', targetId: reportId, action: 'REPORT_VIEWED' },
    });
    const res = await moderator.get(`/api/v1/admin/reports/${reportId}`);
    expect(res.status).toBe(200);
    const body = res.body as Record<string, unknown>;
    expect(body.targetSummary).toBe(`Phase8 Test Item ${RUN}`);
    expect(body.reporterDisplayName).toBeDefined();
    expect(body.status).toBe('OPEN');
    const evidence = body.evidence as { id: string; url: string }[];
    expect(evidence).toHaveLength(1);
    expect(evidence[0]?.id).toBe(attachmentId);
    expect(evidence[0]?.url).toBe(`/api/v1/reports/${reportId}/evidence/${attachmentId}`);
    // The view itself is audited.
    const auditAfter = await ctx.prisma.auditLog.count({
      where: { targetType: 'REPORT', targetId: reportId, action: 'REPORT_VIEWED' },
    });
    expect(auditAfter - auditBefore).toBe(1);
    // The reporter and unrelated users cannot use the staff
    // case view (they keep their participant routes).
    expect((await borrower.get(`/api/v1/admin/reports/${reportId}`)).status).toBe(403);
    expect((await other.get(`/api/v1/admin/reports/${reportId}`)).status).toBe(403);
    expect((await moderator.get(`/api/v1/admin/reports/${randomUUID()}`)).status).toBe(404);
  });

  test('staff case views show the dispute timeline, booking evidence and staff note', async () => {
    const { bookingId, disputeId } = await createDisputedBooking();
    const upload = await borrower.attachEvidence(bookingId, PNG_1X1, 'damage.png');
    expect(upload.status).toBe(201);
    const attachmentId = (upload.body as { id: string }).id;

    const auditBefore = await ctx.prisma.auditLog.count({
      where: { targetType: 'DISPUTE', targetId: disputeId, action: 'DISPUTE_VIEWED' },
    });
    const res = await moderator.get(`/api/v1/admin/disputes/${disputeId}`);
    expect(res.status).toBe(200);
    const body = res.body as Record<string, unknown>;
    expect(body.bookingId).toBe(bookingId);
    expect((body.booking as { status: string }).status).toBe('DISPUTED');
    expect(body.resolutionNote).toBeNull();
    const timeline = body.timeline as { eventType: string; fromStatus: string | null }[];
    expect(timeline.some((event) => event.eventType === 'DISPUTED')).toBe(true);
    expect(timeline.find((event) => event.eventType === 'DISPUTED')?.fromStatus).toBe('ACTIVE');
    const evidence = body.evidence as { id: string; url: string }[];
    expect(evidence).toHaveLength(1);
    expect(evidence[0]?.id).toBe(attachmentId);
    expect(evidence[0]?.url).toBe(`/api/v1/admin/bookings/${bookingId}/evidence/${attachmentId}`);
    const auditAfter = await ctx.prisma.auditLog.count({
      where: { targetType: 'DISPUTE', targetId: disputeId, action: 'DISPUTE_VIEWED' },
    });
    expect(auditAfter - auditBefore).toBe(1);
    // Participants and unrelated users cannot use the staff
    // case view.
    expect((await borrower.get(`/api/v1/admin/disputes/${disputeId}`)).status).toBe(403);
    expect((await other.get(`/api/v1/admin/disputes/${disputeId}`)).status).toBe(403);
    // After resolution the staff-only note is visible in the
    // staff case view (participants see only the summary).
    const resolved = await moderator.patch(`/api/v1/admin/disputes/${disputeId}`, {
      resolution: 'RESOLVED_RETURNED',
      bookingOutcome: 'COMPLETED',
      resolutionNote: 'Staff only: checked the photos.',
    });
    expect(resolved.status).toBe(200);
    const again = await moderator.get(`/api/v1/admin/disputes/${disputeId}`);
    expect((again.body as Record<string, unknown>).resolutionNote).toBe(
      'Staff only: checked the photos.',
    );
  });

  test('staff booking evidence delivery is explicitly authorized and audited; the participant route stays participant-only', async () => {
    const { bookingId, disputeId } = await createDisputedBooking();
    const upload = await borrower.attachEvidence(bookingId, PNG_1X1, 'damage.png');
    expect(upload.status).toBe(201);
    const attachmentId = (upload.body as { id: string }).id;

    const staff = await moderator.get(
      `/api/v1/admin/bookings/${bookingId}/evidence/${attachmentId}`,
    );
    expect(staff.status).toBe(200);
    expect(staff.headers['content-type']).toContain('image/png');
    expect(staff.headers['cache-control']).toBe('private, no-store');
    expect((staff.body as unknown as Buffer).length).toBeGreaterThan(0);
    expect(
      await ctx.prisma.auditLog.count({
        where: { targetType: 'BOOKING', targetId: bookingId, action: 'BOOKING_EVIDENCE_VIEWED' },
      }),
    ).toBe(1);
    // Unrelated users cannot use the staff route.
    expect(
      (await other.get(`/api/v1/admin/bookings/${bookingId}/evidence/${attachmentId}`)).status,
    ).toBe(403);
    // And staff cannot use the participant route: ordinary
    // booking access stays participant-only.
    expect(
      (await moderator.get(`/api/v1/bookings/${bookingId}/evidence/${attachmentId}`)).status,
    ).toBe(404);
    expect(disputeId).toBeDefined();
  });

  test('report updates require a note to close and validate the assignee', async () => {
    const listing = await createPublishedListing(owner);
    const reportRes = await borrower.post('/api/v1/reports', {
      targetType: 'LISTING',
      targetId: listing.id,
      reason: 'INACCURATE_LISTING',
      description: 'Description does not match the item.',
    });
    expect(reportRes.status).toBe(201);
    const reportId = (reportRes.body as unknown as { id: string }).id;
    // Closing without a note is 400.
    const noNote = await moderator.patch(`/api/v1/admin/reports/${reportId}`, {
      status: 'ACTION_TAKEN',
    });
    expect(noNote.status).toBe(400);
    // Assigning to an ordinary user is 400.
    const badAssignee = await moderator.patch(`/api/v1/admin/reports/${reportId}`, {
      status: 'IN_REVIEW',
      assignedToId: borrowerId,
    });
    expect(badAssignee.status).toBe(400);
    // Taking ownership works, and closing with a note works.
    const auditBefore = await ctx.prisma.auditLog.count({ where: { targetId: reportId } });
    const take = await moderator.patch(`/api/v1/admin/reports/${reportId}`, {
      status: 'IN_REVIEW',
    });
    expect(take.status).toBe(200);
    const close = await moderator.patch(`/api/v1/admin/reports/${reportId}`, {
      status: 'ACTION_TAKEN',
      note: 'Listing hidden pending owner correction.',
    });
    expect(close.status).toBe(200);
    const auditAfter = await ctx.prisma.auditLog.count({ where: { targetId: reportId } });
    expect(auditAfter - auditBefore).toBe(2);
    const row = await ctx.prisma.report.findUnique({ where: { id: reportId } });
    expect(row?.status).toBe('ACTION_TAKEN');
    // The reporter was notified of each status change (the
    // Safety page promises a notification), without the
    // internal staff note leaking into it.
    const reporterNotifications = await ctx.prisma.notification.findMany({
      where: { userId: borrowerId, type: 'REPORT_UPDATED', targetId: reportId },
      orderBy: { createdAt: 'asc' },
    });
    expect(reporterNotifications).toHaveLength(2);
    expect(reporterNotifications[0].body).toContain('reviewing your report');
    expect(reporterNotifications[1].body).toContain('took action');
    expect(reporterNotifications[1].body).not.toContain('Listing hidden');
    // An assignment-only update (no status change) does not
    // notify again.
    const assignOnly = await moderator.patch(`/api/v1/admin/reports/${reportId}`, {
      status: 'ACTION_TAKEN',
      note: 'Already closed; assigning for the record.',
    });
    expect(assignOnly.status).toBe(200);
    expect(
      await ctx.prisma.notification.count({
        where: { userId: borrowerId, type: 'REPORT_UPDATED', targetId: reportId },
      }),
    ).toBe(2);
  });

  test('listing moderation hides, restores and removes; hidden listings leave search', async () => {
    const listing = await createPublishedListing(owner);
    const auditBefore = await ctx.prisma.auditLog.count({ where: { targetId: listing.id } });
    const hide = await moderator.patch(`/api/v1/admin/listings/${listing.id}/moderation`, {
      action: 'HIDE',
      reason: 'Reported as unsafe, checking.',
    });
    expect(hide.status).toBe(200);
    expect((hide.body as { status: string }).status).toBe('UNDER_REVIEW');
    // A hidden listing is not in search for strangers.
    const search = await new TestClient(ctx.server).get(
      `/api/v1/listings?q=${encodeURIComponent('Phase8 Test Item')}`,
    );
    expect(search.status).toBe(200);
    const items = (search.body as { items: { id: string }[] }).items;
    expect(items.some((item) => item.id === listing.id)).toBe(false);
    // Restore brings it back.
    const restore = await moderator.patch(`/api/v1/admin/listings/${listing.id}/moderation`, {
      action: 'RESTORE',
      reason: 'Checked, safe to list.',
    });
    expect(restore.status).toBe(200);
    expect((restore.body as { status: string }).status).toBe('PUBLISHED');
    // Remove takes it down for good.
    const remove = await moderator.patch(`/api/v1/admin/listings/${listing.id}/moderation`, {
      action: 'REMOVE',
      reason: 'Prohibited item.',
    });
    expect(remove.status).toBe(200);
    expect((remove.body as { status: string }).status).toBe('REMOVED');
    const auditAfter = await ctx.prisma.auditLog.count({ where: { targetId: listing.id } });
    expect(auditAfter - auditBefore).toBe(3);
    // Hiding a removed listing is invalid.
    const invalid = await moderator.patch(`/api/v1/admin/listings/${listing.id}/moderation`, {
      action: 'HIDE',
      reason: 'Too late.',
    });
    expect(invalid.status).toBe(409);
  });

  test('categories can be created and renamed by an admin; the slug is immutable and unique', async () => {
    const slug = `admin-e2e-${testRunId()}-${RUN}`;
    const create = await admin.post('/api/v1/admin/categories', { name: 'Admin Test', slug });
    expect(create.status).toBe(201);
    const categoryId2 = (create.body as unknown as { id: string }).id;
    const duplicate = await admin.post('/api/v1/admin/categories', { name: 'Admin Test 2', slug });
    expect(duplicate.status).toBe(409);
    expect((duplicate.body as { code: string }).code).toBe('CATEGORY_SLUG_TAKEN');
    const badSlug = await admin.post('/api/v1/admin/categories', {
      name: 'Bad',
      slug: 'Bad Slug!',
    });
    expect(badSlug.status).toBe(400);
    const rename = await admin.patch(`/api/v1/admin/categories/${categoryId2}`, {
      name: 'Admin Test Renamed',
    });
    expect(rename.status).toBe(200);
    expect((rename.body as { name: string }).name).toBe('Admin Test Renamed');
    expect((rename.body as { slug: string }).slug).toBe(slug);
    const list = await admin.get('/api/v1/admin/categories');
    expect(list.status).toBe(200);
    const found = (list.body as unknown as { slug: string; name: string }[]).find(
      (c) => c.slug === slug,
    );
    expect(found?.name).toBe('Admin Test Renamed');
  });

  test('the dashboard numbers match the database', async () => {
    const res = await admin.get('/api/v1/admin/dashboard');
    expect(res.status).toBe(200);
    const dash = res.body as unknown as {
      users: { total: number; byStatus: Record<string, number> };
      listings: { total: number };
      bookings: { total: number };
      reports: { open: number; inReview: number; total: number };
      disputes: { open: number; inReview: number; total: number };
      reviews: { pending: number; total: number };
      recentReports: unknown[];
      recentDisputes: unknown[];
    };
    expect(dash.users.total).toBe(await ctx.prisma.user.count());
    expect(dash.listings.total).toBe(await ctx.prisma.listing.count());
    expect(dash.bookings.total).toBe(await ctx.prisma.booking.count());
    expect(dash.reports.total).toBe(await ctx.prisma.report.count());
    expect(dash.reports.open).toBe(await ctx.prisma.report.count({ where: { status: 'OPEN' } }));
    expect(dash.disputes.total).toBe(await ctx.prisma.dispute.count());
    expect(dash.reviews.total).toBe(await ctx.prisma.review.count());
    expect(dash.reviews.pending).toBe(
      await ctx.prisma.review.count({ where: { status: 'PENDING' } }),
    );
    expect(dash.users.byStatus.ACTIVE).toBe(
      await ctx.prisma.user.count({ where: { status: 'ACTIVE' } }),
    );
    expect(Array.isArray(dash.recentReports)).toBe(true);
    expect(Array.isArray(dash.recentDisputes)).toBe(true);
    expect(dash.recentReports.length).toBeLessThanOrEqual(5);
    // Blueprint §20 analytics recomputed independently.
    const analytics = (
      dash as unknown as {
        analytics: Record<string, number | null>;
      }
    ).analytics;
    const approvedIds = new Set(
      (
        await ctx.prisma.bookingEvent.findMany({
          where: { eventType: 'APPROVED' },
          select: { bookingId: true },
        })
      ).map((row) => row.bookingId),
    );
    const decidedIds = new Set(
      (
        await ctx.prisma.bookingEvent.findMany({
          where: { eventType: { in: ['APPROVED', 'REJECTED'] } },
          select: { bookingId: true },
        })
      ).map((row) => row.bookingId),
    );
    const round4 = (value: number) => Math.round(value * 10000) / 10000;
    expect(analytics.approvalRate).toBe(
      decidedIds.size === 0 ? null : round4(approvedIds.size / decidedIds.size),
    );
    const completed = await ctx.prisma.booking.count({ where: { status: 'COMPLETED' } });
    expect(analytics.completionRate).toBe(
      approvedIds.size === 0 ? null : round4(completed / approvedIds.size),
    );
    const published = await ctx.prisma.listing.count({
      where: { publishedAt: { not: null } },
    });
    const listingsTotal = await ctx.prisma.listing.count();
    expect(analytics.listingConversion).toBe(
      listingsTotal === 0 ? null : round4(published / listingsTotal),
    );
    for (const key of [
      'cancellationRate',
      'disputeRate',
      'repeatUsageRate',
      'medianTimeToFirstResponseHours',
      'medianSafetyResponseHours',
    ]) {
      const value = analytics[key];
      expect(value === null || (typeof value === 'number' && value >= 0)).toBe(true);
    }
  });

  test('audit search is admin-only and filters by actor and action', async () => {
    expect((await moderator.get('/api/v1/admin/audit-logs')).status).toBe(403);
    const byAdmin = await admin.get(`/api/v1/admin/audit-logs?actorId=${adminId}`);
    expect(byAdmin.status).toBe(200);
    const rows = (byAdmin.body as { items: { actorId: string }[] }).items;
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.actorId === adminId)).toBe(true);
    const byAction = await admin.get('/api/v1/admin/audit-logs?action=USER_STATUS');
    expect(byAction.status).toBe(200);
    const actionRows = (byAction.body as { items: { action: string }[] }).items;
    expect(actionRows.length).toBeGreaterThan(0);
    expect(actionRows.every((row) => row.action === 'USER_STATUS')).toBe(true);
  });
});
