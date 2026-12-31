import { randomUUID } from 'node:crypto';
import type { BookingEventType } from '../src/generated/prisma/client';
import * as bcrypt from 'bcryptjs';
import { SessionService } from '../src/auth/session.service';
import { BookingsService } from '../src/bookings/bookings.service';
import {
  BOOKINGS_TEST_PREFIX,
  TestClient,
  cleanupTestUsers,
  createAuthTestApp,
  holdListingLock,
  registerClient,
  grantAdminMfa,
  testEmail,
  waitForLockWaiters,
  type AuthTestApp,
  type TestResponse,
} from './auth-test-utils';
import { runScopedPrefix } from './test-db-setup';

/**
 * Booking engine e2e (blueprint §5.4, §11.4, §14).
 *
 * Runs against the development database (seeded demo data). Write
 * tests use their own users (bookings-e2e- prefix), their own
 * listing per test, and clean up after themselves. Seed rows are
 * never modified. Concurrency is proven through the real service
 * and API, not through Prisma alone.
 */

const RUN = randomUUID().slice(0, 8);

interface E2EBookingEvent {
  id: string;
  eventType: string;
  fromStatus: string | null;
  toStatus: string | null;
  actor: { id: string; displayName: string } | null;
  note: string | null;
  createdAt: string;
}

interface E2EBookingBody {
  id: string;
  startAt: string;
  endAt: string;
  status: string;
  requestMessage: string | null;
  approvedAt: string | null;
  cancelledAt: string | null;
  completedAt: string | null;
  createdAt: string;
  listing: { id: string; slug: string; title: string; images: Array<{ id: string; url: string }> };
  owner: { id: string; displayName: string; approximateArea: string | null };
  borrower: { id: string; displayName: string; approximateArea: string | null };
  events: E2EBookingEvent[];
  [key: string]: unknown;
}

interface E2EBookingList {
  items: E2EBookingBody[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

function asBooking(res: TestResponse): E2EBookingBody {
  return res.body as unknown as E2EBookingBody;
}

function asBookingList(res: TestResponse): E2EBookingList {
  return res.body as unknown as E2EBookingList;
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

describe('bookings e2e', () => {
  let ctx: AuthTestApp;
  let owner: TestClient;
  let borrower: TestClient;
  let other: TestClient;
  let moderator: TestClient;
  let ownerId: string;
  let borrowerId: string;
  let categoryId: string;

  /** A moderator created directly in the database (register only
   * creates USER). The session is real — created through
   * SessionService — so moderation calls go through the same
   * guards as a logged-in moderator. */
  async function createModerator(): Promise<TestClient> {
    const created = await ctx.prisma.user.create({
      data: {
        email: testEmail(BOOKINGS_TEST_PREFIX),
        passwordHash: await bcrypt.hash('TestPassword123456', 12),
        displayName: 'Bookings Moderator',
        role: 'MODERATOR',
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
      },
    });
    const sessions = ctx.app.get(SessionService);
    const session = await sessions.create(created.id, {});
    await grantAdminMfa(ctx.prisma, created.id);
    const client = new TestClient(ctx.server);
    client.setCookie('borrowbox_session', session.rawToken);
    client.setCookie('borrowbox_csrf', session.rawCsrfToken);
    return client;
  }

  /** Delete every booking on test users' listings, then the
   * listings, then the users. */
  async function cleanupBookings(): Promise<void> {
    const listings = await ctx.prisma.listing.findMany({
      where: { owner: { email: { startsWith: runScopedPrefix(BOOKINGS_TEST_PREFIX) } } },
      select: { id: true },
    });
    const ids = listings.map((listing) => listing.id);
    await ctx.prisma.booking.deleteMany({ where: { listingId: { in: ids } } });
    await ctx.prisma.listing.deleteMany({ where: { id: { in: ids } } });
    await cleanupTestUsers(ctx.prisma, BOOKINGS_TEST_PREFIX);
  }

  async function createPublishedListing(client: TestClient): Promise<{ id: string; slug: string }> {
    const createRes = await client.post('/api/v1/listings', {
      title: `Phase5 Test Item ${RUN}`,
      description: 'A test listing created by the Phase 5 e2e spec.',
      categoryId,
      condition: 'GOOD',
      lendingMode: 'FREE',
      pickupArea: 'Dhanmondi, Dhaka',
    });
    expect(createRes.status).toBe(201);
    const listing = createRes.body as unknown as { id: string; slug: string };
    const publishRes = await client.post(`/api/v1/listings/${listing.id}/publish`, {});
    expect(publishRes.status).toBe(200);
    return listing;
  }

  async function requestBooking(
    client: TestClient,
    listingId: string,
    overrides: Record<string, unknown> = {},
  ): Promise<TestResponse> {
    return client.post(`/api/v1/listings/${listingId}/bookings`, validRequestBody(overrides));
  }

  async function requestBookingOk(
    client: TestClient,
    listingId: string,
    overrides: Record<string, unknown> = {},
  ): Promise<E2EBookingBody> {
    const res = await requestBooking(client, listingId, overrides);
    expect(res.status).toBe(201);
    return asBooking(res);
  }

  /** Insert a booking directly, bypassing API validation — used
   * only to build a stale PENDING booking whose start has passed. */
  async function insertBooking(
    listingId: string,
    status: 'PENDING' | 'APPROVED',
    startAt: string,
    endAt: string,
  ): Promise<string> {
    const booking = await ctx.prisma.booking.create({
      data: {
        listingId,
        ownerId,
        borrowerId,
        status,
        startAt: new Date(startAt),
        endAt: new Date(endAt),
      },
    });
    await ctx.prisma.bookingEvent.create({
      data: {
        bookingId: booking.id,
        actorId: borrowerId,
        eventType: 'REQUESTED',
        fromStatus: null,
        toStatus: 'PENDING',
        note: null,
      },
    });
    return booking.id;
  }

  async function countEvents(bookingId: string, eventType?: BookingEventType): Promise<number> {
    return ctx.prisma.bookingEvent.count({
      where: { bookingId, ...(eventType !== undefined ? { eventType } : {}) },
    });
  }

  beforeAll(async () => {
    ctx = await createAuthTestApp();
    owner = await registerClient(
      ctx.server,
      testEmail(BOOKINGS_TEST_PREFIX),
      'TestPassword123456',
      'Booking Owner',
    );
    borrower = await registerClient(
      ctx.server,
      testEmail(BOOKINGS_TEST_PREFIX),
      'TestPassword123456',
      'Booking Borrower',
    );
    other = await registerClient(
      ctx.server,
      testEmail(BOOKINGS_TEST_PREFIX),
      'TestPassword123456',
      'Booking Other',
    );
    moderator = await createModerator();
    const ownerMe = await owner.get('/api/v1/users/me');
    ownerId = (ownerMe.body as unknown as { id: string }).id;
    const borrowerMe = await borrower.get('/api/v1/users/me');
    borrowerId = (borrowerMe.body as unknown as { id: string }).id;
    const categoriesRes = await owner.get('/api/v1/categories');
    expect(categoriesRes.status).toBe(200);
    const categories = (
      categoriesRes.body as unknown as { categories: Array<{ id: string; slug: string }> }
    ).categories;
    const books = categories.find((category) => category.slug === 'books');
    expect(books).toBeDefined();
    categoryId = books!.id;
  }, 60000);

  afterAll(async () => {
    await cleanupBookings();
    await ctx.app.close();
  });

  afterEach(async () => {
    const listings = await ctx.prisma.listing.findMany({
      where: { owner: { email: { startsWith: runScopedPrefix(BOOKINGS_TEST_PREFIX) } } },
      select: { id: true },
    });
    const ids = listings.map((listing) => listing.id);
    await ctx.prisma.booking.deleteMany({ where: { listingId: { in: ids } } });
    await ctx.prisma.listing.deleteMany({ where: { id: { in: ids } } });
  });

  describe('requesting a booking', () => {
    it('creates a PENDING booking with a REQUESTED event', async () => {
      const listing = await createPublishedListing(owner);
      const res = await requestBooking(borrower, listing.id);
      expect(res.status).toBe(201);
      const booking = asBooking(res);
      expect(booking.status).toBe('PENDING');
      expect(booking.listing.id).toBe(listing.id);
      expect(booking.owner.id).toBe(ownerId);
      expect(booking.borrower.id).toBe(borrowerId);
      expect(booking.requestMessage).toBe('I would like to borrow this for the weekend.');
      expect(booking.approvedAt).toBeNull();
      expect(booking.events).toHaveLength(1);
      expect(booking.events[0].eventType).toBe('REQUESTED');
      expect(booking.events[0].toStatus).toBe('PENDING');
      expect(booking.events[0].actor?.displayName).toBe('Booking Borrower');
      const stored = await ctx.prisma.booking.findUnique({ where: { id: booking.id } });
      expect(stored?.status).toBe('PENDING');
    });

    it('rejects guests with 401', async () => {
      const listing = await createPublishedListing(owner);
      const guest = new TestClient(ctx.server);
      await guest.get('/api/v1/health/live');
      const res = await requestBooking(guest, listing.id);
      expect(res.status).toBe(401);
    });

    it('rejects a request without pickup-rule acceptance', async () => {
      const listing = await createPublishedListing(owner);
      const res = await requestBooking(borrower, listing.id, { acceptPickupRules: false });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_ERROR');
    });

    it('rejects past, reversed and too-long date ranges', async () => {
      const listing = await createPublishedListing(owner);
      const past = await requestBooking(borrower, listing.id, {
        startAt: isoDaysFromNow(-1),
        endAt: isoDaysFromNow(2),
      });
      expect(past.status).toBe(400);
      const reversed = await requestBooking(borrower, listing.id, {
        startAt: isoDaysFromNow(6),
        endAt: isoDaysFromNow(3),
      });
      expect(reversed.status).toBe(400);
      const tooLong = await requestBooking(borrower, listing.id, {
        startAt: isoDaysFromNow(3),
        endAt: isoDaysFromNow(34),
      });
      expect(tooLong.status).toBe(400);
    });

    it('rejects self-booking with 403', async () => {
      const listing = await createPublishedListing(owner);
      const res = await requestBooking(owner, listing.id);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('SELF_BOOKING');
    });

    it('returns 404 for a draft listing to a non-owner', async () => {
      const createRes = await owner.post('/api/v1/listings', {
        title: `Phase5 Draft ${RUN}`,
        description: 'Draft listing for the booking 404 test.',
        categoryId,
        condition: 'GOOD',
        lendingMode: 'FREE',
        pickupArea: 'Dhanmondi, Dhaka',
      });
      expect(createRes.status).toBe(201);
      const draft = createRes.body as unknown as { id: string };
      const res = await requestBooking(borrower, draft.id);
      expect(res.status).toBe(404);
    });

    it('rejects dates already taken by a confirmed booking', async () => {
      const listing = await createPublishedListing(owner);
      const first = await requestBookingOk(borrower, listing.id);
      const approveRes = await owner.post(`/api/v1/bookings/${first.id}/approve`, {});
      expect(approveRes.status).toBe(200);
      const res = await requestBooking(borrower, listing.id, {
        startAt: isoDaysFromNow(4),
        endAt: isoDaysFromNow(8),
      });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('BOOKING_CONFLICT');
    });

    it('allows adjacent intervals next to a confirmed booking', async () => {
      const listing = await createPublishedListing(owner);
      const first = await requestBookingOk(borrower, listing.id);
      const approveRes = await owner.post(`/api/v1/bookings/${first.id}/approve`, {});
      expect(approveRes.status).toBe(200);
      // Half-open [start, end): starts exactly when the approved
      // booking ends, so there is no overlap.
      const res = await requestBooking(borrower, listing.id, {
        startAt: isoDaysFromNow(6),
        endAt: isoDaysFromNow(9),
      });
      expect(res.status).toBe(201);
    });

    it('rejects dates blocked by the owner', async () => {
      const listing = await createPublishedListing(owner);
      const blocksRes = await owner.put(`/api/v1/listings/${listing.id}/availability-blocks`, {
        blocks: [{ startAt: isoDaysFromNow(4), endAt: isoDaysFromNow(5), reason: 'On holiday' }],
      });
      expect(blocksRes.status).toBe(200);
      const res = await requestBooking(borrower, listing.id, {
        startAt: isoDaysFromNow(4),
        endAt: isoDaysFromNow(7),
      });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('AVAILABILITY_CONFLICT');
    });

    it('allows overlapping PENDING requests', async () => {
      const listing = await createPublishedListing(owner);
      const first = await requestBookingOk(borrower, listing.id);
      expect(first.status).toBe('PENDING');
      const second = await requestBooking(borrower, listing.id, {
        startAt: isoDaysFromNow(4),
        endAt: isoDaysFromNow(7),
      });
      expect(second.status).toBe(201);
      expect(asBooking(second).status).toBe('PENDING');
    });
  });

  describe('reading bookings', () => {
    it('shows the detail to both participants with a timeline, and 404 to others', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      const borrowerRes = await borrower.get(`/api/v1/bookings/${booking.id}`);
      expect(borrowerRes.status).toBe(200);
      expect(asBooking(borrowerRes).events).toHaveLength(1);
      const ownerRes = await owner.get(`/api/v1/bookings/${booking.id}`);
      expect(ownerRes.status).toBe(200);
      const otherRes = await other.get(`/api/v1/bookings/${booking.id}`);
      expect(otherRes.status).toBe(404);
      const guest = new TestClient(ctx.server);
      await guest.get('/api/v1/health/live');
      const guestRes = await guest.get(`/api/v1/bookings/${booking.id}`);
      expect(guestRes.status).toBe(401);
    });

    it('lists borrowed and lent bookings separately, with status filter and pagination', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      const borrowedRes = await borrower.get('/api/v1/bookings?role=borrowed');
      expect(borrowedRes.status).toBe(200);
      const borrowed = asBookingList(borrowedRes);
      expect(borrowed.items.map((item) => item.id)).toContain(booking.id);
      const lentRes = await borrower.get('/api/v1/bookings?role=lent');
      expect(asBookingList(lentRes).items.map((item) => item.id)).not.toContain(booking.id);
      const ownerLentRes = await owner.get('/api/v1/bookings?role=lent');
      expect(asBookingList(ownerLentRes).items.map((item) => item.id)).toContain(booking.id);
      const pendingRes = await borrower.get('/api/v1/bookings?role=borrowed&status=PENDING');
      expect(asBookingList(pendingRes).items.map((item) => item.id)).toContain(booking.id);
      const approvedRes = await borrower.get('/api/v1/bookings?role=borrowed&status=APPROVED');
      expect(asBookingList(approvedRes).items.map((item) => item.id)).not.toContain(booking.id);
      const pagedRes = await borrower.get('/api/v1/bookings?role=borrowed&limit=1');
      const paged = asBookingList(pagedRes);
      expect(paged.items.length).toBeLessThanOrEqual(1);
      expect(paged.limit).toBe(1);
      expect(paged.total).toBeGreaterThanOrEqual(1);
    });

    it('rejects an invalid role and a limit above 50', async () => {
      const badRole = await borrower.get('/api/v1/bookings?role=everyone');
      expect(badRole.status).toBe(400);
      const badLimit = await borrower.get('/api/v1/bookings?role=borrowed&limit=51');
      expect(badLimit.status).toBe(400);
    });

    it('returns 400 for a non-UUID id and 404 for an unknown booking', async () => {
      const badId = await borrower.get('/api/v1/bookings/not-a-uuid');
      expect(badId.status).toBe(400);
      const unknown = await borrower.get(`/api/v1/bookings/${randomUUID()}`);
      expect(unknown.status).toBe(404);
    });
  });

  describe('approving and rejecting', () => {
    it('approves a pending booking as the owner, with event and approvedAt', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      const res = await owner.post(`/api/v1/bookings/${booking.id}/approve`, {});
      expect(res.status).toBe(200);
      const approved = asBooking(res);
      expect(approved.status).toBe('APPROVED');
      expect(approved.approvedAt).not.toBeNull();
      expect(approved.events).toHaveLength(2);
      expect(approved.events[1].eventType).toBe('APPROVED');
      expect(approved.events[1].fromStatus).toBe('PENDING');
      expect(approved.events[1].toStatus).toBe('APPROVED');
      expect(approved.events[1].actor?.displayName).toBe('Booking Owner');
    });

    it('rejects approval by the borrower with 403 and by a stranger with 404', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      const borrowerRes = await borrower.post(`/api/v1/bookings/${booking.id}/approve`, {});
      expect(borrowerRes.status).toBe(403);
      const otherRes = await other.post(`/api/v1/bookings/${booking.id}/approve`, {});
      expect(otherRes.status).toBe(404);
      const stillPending = await ctx.prisma.booking.findUnique({ where: { id: booking.id } });
      expect(stillPending?.status).toBe('PENDING');
    });

    it('rejects a second approval with 409 and writes no duplicate event', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      const first = await owner.post(`/api/v1/bookings/${booking.id}/approve`, {});
      expect(first.status).toBe(200);
      const second = await owner.post(`/api/v1/bookings/${booking.id}/approve`, {});
      expect(second.status).toBe(409);
      expect(second.body.code).toBe('BOOKING_STATUS_INVALID');
      expect(await countEvents(booking.id, 'APPROVED')).toBe(1);
      expect(await countEvents(booking.id)).toBe(2);
    });

    it('rejects a booking as the owner, with the reason as the event note', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      const res = await owner.post(`/api/v1/bookings/${booking.id}/reject`, {
        reason: 'I need it myself that week.',
      });
      expect(res.status).toBe(200);
      const rejected = asBooking(res);
      expect(rejected.status).toBe('REJECTED');
      expect(rejected.events).toHaveLength(2);
      expect(rejected.events[1].eventType).toBe('REJECTED');
      expect(rejected.events[1].note).toBe('I need it myself that week.');
      const borrowerRes = await borrower.post(`/api/v1/bookings/${booking.id}/reject`, {});
      // The actor check runs before the state check: only the owner
      // can reject, whatever the booking's current state.
      expect(borrowerRes.status).toBe(403);
    });

    it('refuses approval when a block appears after the request, leaving it PENDING', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      const blocksRes = await owner.put(`/api/v1/listings/${listing.id}/availability-blocks`, {
        blocks: [{ startAt: isoDaysFromNow(4), endAt: isoDaysFromNow(5), reason: 'Repair' }],
      });
      expect(blocksRes.status).toBe(200);
      const res = await owner.post(`/api/v1/bookings/${booking.id}/approve`, {});
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('AVAILABILITY_CONFLICT');
      const stored = await ctx.prisma.booking.findUnique({ where: { id: booking.id } });
      expect(stored?.status).toBe('PENDING');
      expect(await countEvents(booking.id, 'APPROVED')).toBe(0);
    });

    it('approves exactly one of two concurrent overlapping requests', async () => {
      const listing = await createPublishedListing(owner);
      const first = await requestBookingOk(borrower, listing.id, {
        startAt: isoDaysFromNow(3),
        endAt: isoDaysFromNow(6),
      });
      const second = await requestBookingOk(borrower, listing.id, {
        startAt: isoDaysFromNow(4),
        endAt: isoDaysFromNow(7),
      });
      const results = await Promise.allSettled([
        owner.post(`/api/v1/bookings/${first.id}/approve`, {}),
        owner.post(`/api/v1/bookings/${second.id}/approve`, {}),
      ]);
      const statuses = results.map((result) =>
        result.status === 'fulfilled' ? result.value.status : 'rejected',
      );
      expect(statuses.sort()).toEqual([200, 409]);
      const approvedCount = await ctx.prisma.booking.count({
        where: { id: { in: [first.id, second.id] }, status: 'APPROVED' },
      });
      const pendingCount = await ctx.prisma.booking.count({
        where: { id: { in: [first.id, second.id] }, status: 'PENDING' },
      });
      expect(approvedCount).toBe(1);
      expect(pendingCount).toBe(1);
      const approvalEvents = await ctx.prisma.bookingEvent.count({
        where: { bookingId: { in: [first.id, second.id] }, eventType: 'APPROVED' },
      });
      expect(approvalEvents).toBe(1);
      const failed = results.find(
        (result) => result.status === 'fulfilled' && result.value.status === 409,
      );
      expect(failed).toBeDefined();
      if (failed?.status === 'fulfilled') {
        expect(failed.value.body.code).toBe('BOOKING_CONFLICT');
      }
    });

    it('refuses approval after a moderator removes the listing, with no approval side effects', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      const removed = await moderator.patch(`/api/v1/admin/listings/${listing.id}/moderation`, {
        action: 'REMOVE',
        reason: 'Stolen item report.',
      });
      expect(removed.status).toBe(200);
      const res = await owner.post(`/api/v1/bookings/${booking.id}/approve`, {});
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('LISTING_NOT_AVAILABLE');
      const stored = await ctx.prisma.booking.findUnique({ where: { id: booking.id } });
      expect(stored?.status).toBe('PENDING');
      expect(await countEvents(booking.id, 'APPROVED')).toBe(0);
      expect(await ctx.prisma.handover.count({ where: { bookingId: booking.id } })).toBe(0);
      expect(
        await ctx.prisma.notification.count({
          where: { userId: borrowerId, type: 'BOOKING_APPROVED', targetId: booking.id },
        }),
      ).toBe(0);
    });

    it('refuses approval when the listing is paused by the owner', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      const paused = await owner.post(`/api/v1/listings/${listing.id}/pause`, {});
      expect(paused.status).toBe(200);
      const res = await owner.post(`/api/v1/bookings/${booking.id}/approve`, {});
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('LISTING_NOT_AVAILABLE');
      expect(await countEvents(booking.id, 'APPROVED')).toBe(0);
    });

    it('refuses approval when a moderator hides the listing', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      const hidden = await moderator.patch(`/api/v1/admin/listings/${listing.id}/moderation`, {
        action: 'HIDE',
        reason: 'Under review.',
      });
      expect(hidden.status).toBe(200);
      const res = await owner.post(`/api/v1/bookings/${booking.id}/approve`, {});
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('LISTING_NOT_AVAILABLE');
      expect(await countEvents(booking.id, 'APPROVED')).toBe(0);
    });

    it('concurrent hide and approval leave exactly one consistent outcome', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      const results = await Promise.allSettled([
        moderator.patch(`/api/v1/admin/listings/${listing.id}/moderation`, {
          action: 'HIDE',
          reason: 'Under review.',
        }),
        owner.post(`/api/v1/bookings/${booking.id}/approve`, {}),
      ]);
      const statuses = results.map((result) =>
        result.status === 'fulfilled' ? result.value.status : 'rejected',
      );
      const storedBooking = await ctx.prisma.booking.findUnique({ where: { id: booking.id } });
      const storedListing = await ctx.prisma.listing.findUnique({ where: { id: listing.id } });
      const approvalEvents = await countEvents(booking.id, 'APPROVED');
      if (storedBooking?.status === 'APPROVED') {
        // Approval won: the listing was still published when it
        // was approved, so the approval stands. The hide may
        // still land afterwards (a listing with a confirmed
        // booking can be hidden from new requests), so the
        // listing is PUBLISHED or UNDER_REVIEW — never a
        // refused approval on a hidden listing.
        expect(statuses.sort()).toEqual([200, 200]);
        expect(approvalEvents).toBe(1);
        expect(['PUBLISHED', 'UNDER_REVIEW']).toContain(storedListing?.status);
      } else {
        // Hide won: the listing was under review when the
        // approval was attempted, so the approval was refused
        // and the booking is still pending with no approval.
        expect(statuses.sort()).toEqual([200, 409]);
        expect(storedBooking?.status).toBe('PENDING');
        expect(storedListing?.status).toBe('UNDER_REVIEW');
        expect(approvalEvents).toBe(0);
      }
    });

    it('concurrent block replacement and approval leave exactly one consistent outcome', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      const results = await Promise.allSettled([
        owner.put(`/api/v1/listings/${listing.id}/availability-blocks`, {
          blocks: [{ startAt: isoDaysFromNow(4), endAt: isoDaysFromNow(5), reason: 'Repair' }],
        }),
        owner.post(`/api/v1/bookings/${booking.id}/approve`, {}),
      ]);
      const statuses = results.map((result) =>
        result.status === 'fulfilled' ? result.value.status : 'rejected',
      );
      expect(statuses.sort()).toEqual([200, 409]);
      const stored = await ctx.prisma.booking.findUnique({ where: { id: booking.id } });
      const blocks = await ctx.prisma.availabilityBlock.findMany({
        where: { listingId: listing.id },
      });
      if (stored?.status === 'APPROVED') {
        // Approval won: the conflicting block was refused.
        expect(blocks).toHaveLength(0);
        expect(await countEvents(booking.id, 'APPROVED')).toBe(1);
      } else {
        // Block won: the approval was refused on the conflict.
        expect(stored?.status).toBe('PENDING');
        expect(blocks).toHaveLength(1);
        expect(await countEvents(booking.id, 'APPROVED')).toBe(0);
      }
    });

    it('returns 409 (not 404) for a Phase 6 action in the wrong state', async () => {
      // Phase 6 implemented ready-for-pickup: the route exists,
      // so a PENDING booking is a state error, not a missing
      // route. Full handover coverage lives in handover.e2e-spec.
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      const res = await owner.post(`/api/v1/bookings/${booking.id}/ready-for-pickup`, {});
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('BOOKING_STATUS_INVALID');
    });
  });

  describe('concurrent transitions (correction A2)', () => {
    it('duplicate identical requests return the same booking instead of creating two', async () => {
      const listing = await createPublishedListing(owner);
      const results = await Promise.allSettled([
        requestBooking(borrower, listing.id),
        requestBooking(borrower, listing.id),
      ]);
      const statuses = results.map((result) =>
        result.status === 'fulfilled' ? result.value.status : 'rejected',
      );
      expect(statuses).toEqual([201, 201]);
      const ids = results.map((result) =>
        result.status === 'fulfilled' ? asBooking(result.value).id : null,
      );
      expect(ids[0]).toBe(ids[1]);
      expect(await ctx.prisma.booking.count({ where: { listingId: listing.id } })).toBe(1);
      expect(await countEvents(ids[0] as string, 'REQUESTED')).toBe(1);
    });

    it('duplicate reject leaves one REJECTED event and one notification', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      const results = await Promise.allSettled([
        owner.post(`/api/v1/bookings/${booking.id}/reject`, { reason: 'Busy that week.' }),
        owner.post(`/api/v1/bookings/${booking.id}/reject`, { reason: 'Busy that week.' }),
      ]);
      const statuses = results.map((result) =>
        result.status === 'fulfilled' ? result.value.status : 'rejected',
      );
      expect(statuses.sort()).toEqual([200, 409]);
      const stored = await ctx.prisma.booking.findUnique({ where: { id: booking.id } });
      expect(stored?.status).toBe('REJECTED');
      expect(await countEvents(booking.id, 'REJECTED')).toBe(1);
      expect(await countEvents(booking.id)).toBe(2);
      expect(
        await ctx.prisma.notification.count({
          where: { userId: borrowerId, type: 'BOOKING_REJECTED', targetId: booking.id },
        }),
      ).toBe(1);
    });

    it('duplicate cancel leaves one CANCELLED event', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      const results = await Promise.allSettled([
        borrower.post(`/api/v1/bookings/${booking.id}/cancel`, { reason: 'Changed my mind.' }),
        borrower.post(`/api/v1/bookings/${booking.id}/cancel`, { reason: 'Changed my mind.' }),
      ]);
      const statuses = results.map((result) =>
        result.status === 'fulfilled' ? result.value.status : 'rejected',
      );
      expect(statuses.sort()).toEqual([200, 409]);
      const stored = await ctx.prisma.booking.findUnique({ where: { id: booking.id } });
      expect(stored?.status).toBe('CANCELLED');
      expect(stored?.cancelledAt).not.toBeNull();
      expect(await countEvents(booking.id, 'CANCELLED')).toBe(1);
    });

    it('reject versus approve leaves exactly one decision', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      const results = await Promise.allSettled([
        owner.post(`/api/v1/bookings/${booking.id}/reject`, { reason: 'Not available.' }),
        owner.post(`/api/v1/bookings/${booking.id}/approve`, {}),
      ]);
      const statuses = results.map((result) =>
        result.status === 'fulfilled' ? result.value.status : 'rejected',
      );
      expect(statuses.sort()).toEqual([200, 409]);
      const stored = await ctx.prisma.booking.findUnique({ where: { id: booking.id } });
      const rejected = await countEvents(booking.id, 'REJECTED');
      const approved = await countEvents(booking.id, 'APPROVED');
      expect(rejected + approved).toBe(1);
      expect(stored?.status).toBe(rejected === 1 ? 'REJECTED' : 'APPROVED');
    });

    it('cancel versus approve leaves exactly one outcome', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      const detail = await borrower.get(`/api/v1/bookings/${booking.id}`);
      const version = (detail.body as unknown as { version: number }).version;
      const results = await Promise.allSettled([
        borrower.post(`/api/v1/bookings/${booking.id}/cancel`, {
          reason: 'Changed my mind.',
          expectedVersion: version,
        }),
        owner.post(`/api/v1/bookings/${booking.id}/approve`, { expectedVersion: version }),
      ]);
      const statuses = results.map((result) =>
        result.status === 'fulfilled' ? result.value.status : 'rejected',
      );
      expect(statuses.sort()).toEqual([200, 409]);
      const stored = await ctx.prisma.booking.findUnique({ where: { id: booking.id } });
      const cancelled = await countEvents(booking.id, 'CANCELLED');
      const approved = await countEvents(booking.id, 'APPROVED');
      expect(cancelled + approved).toBe(1);
      expect(stored?.status).toBe(cancelled === 1 ? 'CANCELLED' : 'APPROVED');
    });

    it('duplicate expiry sweeps expire a stale booking once', async () => {
      const listing = await createPublishedListing(owner);
      const staleId = await insertBooking(
        listing.id,
        'PENDING',
        isoDaysFromNow(-2),
        isoDaysFromNow(-1),
      );
      const service = ctx.app.get(BookingsService);
      const results = await Promise.all([
        service.expireStalePendingBookings({ id: { in: [staleId] } }),
        service.expireStalePendingBookings({ id: { in: [staleId] } }),
      ]);
      expect(results.reduce((sum, count) => sum + count, 0)).toBe(1);
      const stored = await ctx.prisma.booking.findUnique({ where: { id: staleId } });
      expect(stored?.status).toBe('EXPIRED');
      expect(await countEvents(staleId, 'EXPIRED')).toBe(1);
    });
  });

  describe('request revalidation after the listing lock (follow-up §2)', () => {
    // A third connection holds the listing row; the winning
    // operation queues first, the new request second. On release
    // the winner commits and the request must revalidate on
    // current state instead of trusting its pre-lock reads. The
    // original pending request always remains; a losing request
    // creates no booking, event or notification.
    async function raceRequestAgainst(
      listingId: string,
      winner: () => Promise<TestResponse>,
    ): Promise<{ winnerRes: TestResponse; requestRes: TestResponse }> {
      const holder = await holdListingLock(listingId);
      try {
        const winnerPromise = winner();
        await waitForLockWaiters(ctx.prisma, 1);
        const requestPromise = requestBooking(other, listingId, {
          startAt: isoDaysFromNow(15),
          endAt: isoDaysFromNow(17),
        });
        await waitForLockWaiters(ctx.prisma, 2);
        holder.release();
        const [winnerRes, requestRes] = await Promise.all([winnerPromise, requestPromise]);
        return { winnerRes, requestRes };
      } finally {
        holder.release();
        await holder.done;
      }
    }

    async function ownerRequestNotifications(): Promise<number> {
      return ctx.prisma.notification.count({
        where: { userId: ownerId, type: 'BOOKING_REQUESTED' },
      });
    }

    async function expectNothingCreated(
      listingId: string,
      originalBookingId: string,
      notificationsBefore: number,
    ) {
      const bookings = await ctx.prisma.booking.findMany({ where: { listingId } });
      expect(bookings).toHaveLength(1);
      expect(bookings[0]?.id).toBe(originalBookingId);
      expect(bookings[0]?.status).toBe('PENDING');
      expect(await ctx.prisma.bookingEvent.count({ where: { booking: { listingId } } })).toBe(1);
      expect(await ownerRequestNotifications()).toBe(notificationsBefore);
    }

    it('a request losing the race to owner pause creates nothing', async () => {
      const listing = await createPublishedListing(owner);
      const original = await requestBookingOk(borrower, listing.id);
      const notificationsBefore = await ownerRequestNotifications();
      const { winnerRes, requestRes } = await raceRequestAgainst(listing.id, () =>
        owner.post(`/api/v1/listings/${listing.id}/pause`, {}),
      );
      expect(winnerRes.status).toBe(200);
      expect(requestRes.status).toBe(404);
      expect(requestRes.body.code).toBe('NOT_FOUND');
      const stored = await ctx.prisma.listing.findUniqueOrThrow({ where: { id: listing.id } });
      expect(stored.status).toBe('PAUSED');
      await expectNothingCreated(listing.id, original.id, notificationsBefore);
    });

    it('a request losing the race to moderation hide creates nothing', async () => {
      const listing = await createPublishedListing(owner);
      const original = await requestBookingOk(borrower, listing.id);
      const notificationsBefore = await ownerRequestNotifications();
      const { winnerRes, requestRes } = await raceRequestAgainst(listing.id, () =>
        moderator.patch(`/api/v1/admin/listings/${listing.id}/moderation`, {
          action: 'HIDE',
          reason: 'Under review.',
        }),
      );
      expect(winnerRes.status).toBe(200);
      expect(requestRes.status).toBe(404);
      expect(requestRes.body.code).toBe('NOT_FOUND');
      const stored = await ctx.prisma.listing.findUniqueOrThrow({ where: { id: listing.id } });
      expect(stored.status).toBe('UNDER_REVIEW');
      await expectNothingCreated(listing.id, original.id, notificationsBefore);
    });

    it('a request losing the race to moderation removal creates nothing', async () => {
      const listing = await createPublishedListing(owner);
      const original = await requestBookingOk(borrower, listing.id);
      const notificationsBefore = await ownerRequestNotifications();
      const { winnerRes, requestRes } = await raceRequestAgainst(listing.id, () =>
        moderator.patch(`/api/v1/admin/listings/${listing.id}/moderation`, {
          action: 'REMOVE',
          reason: 'Stolen item report.',
        }),
      );
      expect(winnerRes.status).toBe(200);
      expect(requestRes.status).toBe(404);
      expect(requestRes.body.code).toBe('NOT_FOUND');
      const stored = await ctx.prisma.listing.findUniqueOrThrow({ where: { id: listing.id } });
      expect(stored.status).toBe('REMOVED');
      expect(stored.deletedAt).not.toBeNull();
      await expectNothingCreated(listing.id, original.id, notificationsBefore);
    });

    it('a request committing first stands, and its retry returns the same booking', async () => {
      const listing = await createPublishedListing(owner);
      const holder = await holdListingLock(listing.id);
      let created: E2EBookingBody;
      try {
        const requestPromise = requestBooking(other, listing.id, {
          startAt: isoDaysFromNow(15),
          endAt: isoDaysFromNow(17),
        });
        await waitForLockWaiters(ctx.prisma, 1);
        const pausePromise = owner.post(`/api/v1/listings/${listing.id}/pause`, {});
        await waitForLockWaiters(ctx.prisma, 2);
        holder.release();
        const [requestRes, pauseRes] = await Promise.all([requestPromise, pausePromise]);
        expect(requestRes.status).toBe(201);
        expect(pauseRes.status).toBe(200);
        created = asBooking(requestRes);
        expect(created.status).toBe('PENDING');
      } finally {
        holder.release();
        await holder.done;
      }
      // The request committed before the pause, so it stands.
      // The normal same-request retry (listing published again)
      // returns the same booking, never a second one.
      const unpaused = await owner.post(`/api/v1/listings/${listing.id}/publish`, {});
      expect(unpaused.status).toBe(200);
      const retry = await requestBooking(other, listing.id, {
        startAt: isoDaysFromNow(15),
        endAt: isoDaysFromNow(17),
      });
      expect(retry.status).toBe(201);
      expect(asBooking(retry).id).toBe(created.id);
      expect(await ctx.prisma.booking.count({ where: { listingId: listing.id } })).toBe(1);
      expect(await countEvents(created.id, 'REQUESTED')).toBe(1);
    });
  });

  describe('cancelling', () => {
    it('lets the borrower cancel a pending request', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      const res = await borrower.post(`/api/v1/bookings/${booking.id}/cancel`, {
        reason: 'Plans changed.',
      });
      expect(res.status).toBe(200);
      const cancelled = asBooking(res);
      expect(cancelled.status).toBe('CANCELLED');
      expect(cancelled.cancelledAt).not.toBeNull();
      expect(cancelled.events).toHaveLength(2);
      expect(cancelled.events[1].eventType).toBe('CANCELLED');
      expect(cancelled.events[1].note).toBe('Plans changed.');
    });

    it('lets the owner reject instead of cancelling a pending request', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      const res = await owner.post(`/api/v1/bookings/${booking.id}/cancel`, {});
      expect(res.status).toBe(403);
      const stored = await ctx.prisma.booking.findUnique({ where: { id: booking.id } });
      expect(stored?.status).toBe('PENDING');
    });

    it('lets either participant cancel an approved booking', async () => {
      const listing = await createPublishedListing(owner);
      const first = await requestBookingOk(borrower, listing.id);
      const approveRes = await owner.post(`/api/v1/bookings/${first.id}/approve`, {});
      expect(approveRes.status).toBe(200);
      const ownerCancel = await owner.post(`/api/v1/bookings/${first.id}/cancel`, {});
      expect(ownerCancel.status).toBe(200);
      expect(asBooking(ownerCancel).status).toBe('CANCELLED');

      const second = await requestBookingOk(borrower, listing.id, {
        startAt: isoDaysFromNow(8),
        endAt: isoDaysFromNow(10),
      });
      const approveSecond = await owner.post(`/api/v1/bookings/${second.id}/approve`, {});
      expect(approveSecond.status).toBe(200);
      const borrowerCancel = await borrower.post(`/api/v1/bookings/${second.id}/cancel`, {});
      expect(borrowerCancel.status).toBe(200);
      expect(asBooking(borrowerCancel).status).toBe('CANCELLED');
    });

    it('returns 404 for a stranger and 409 for a terminal booking', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      const stranger = await other.post(`/api/v1/bookings/${booking.id}/cancel`, {});
      expect(stranger.status).toBe(404);
      const cancelled = await borrower.post(`/api/v1/bookings/${booking.id}/cancel`, {});
      expect(cancelled.status).toBe(200);
      const again = await borrower.post(`/api/v1/bookings/${booking.id}/cancel`, {});
      expect(again.status).toBe(409);
      expect(await countEvents(booking.id, 'CANCELLED')).toBe(1);
    });
  });

  describe('expiry', () => {
    it('expires a stale pending booking on read, with a system event', async () => {
      const listing = await createPublishedListing(owner);
      const staleId = await insertBooking(
        listing.id,
        'PENDING',
        isoDaysFromNow(-2),
        isoDaysFromNow(1),
      );
      const res = await borrower.get(`/api/v1/bookings/${staleId}`);
      expect(res.status).toBe(200);
      const booking = asBooking(res);
      expect(booking.status).toBe('EXPIRED');
      expect(booking.events).toHaveLength(2);
      expect(booking.events[1].eventType).toBe('EXPIRED');
      expect(booking.events[1].actor).toBeNull();
      const stored = await ctx.prisma.booking.findUnique({ where: { id: staleId } });
      expect(stored?.status).toBe('EXPIRED');
    });

    it('refuses approval of a stale booking with 409 BOOKING_EXPIRED', async () => {
      const listing = await createPublishedListing(owner);
      const staleId = await insertBooking(
        listing.id,
        'PENDING',
        isoDaysFromNow(-2),
        isoDaysFromNow(1),
      );
      const res = await owner.post(`/api/v1/bookings/${staleId}/approve`, {});
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('BOOKING_EXPIRED');
      expect(await countEvents(staleId, 'APPROVED')).toBe(0);
      expect(await countEvents(staleId, 'EXPIRED')).toBe(1);
    });

    it('does not list an expired booking under the PENDING filter', async () => {
      const listing = await createPublishedListing(owner);
      const staleId = await insertBooking(
        listing.id,
        'PENDING',
        isoDaysFromNow(-2),
        isoDaysFromNow(1),
      );
      const pendingRes = await borrower.get('/api/v1/bookings?role=borrowed&status=PENDING');
      expect(pendingRes.status).toBe(200);
      expect(asBookingList(pendingRes).items.map((item) => item.id)).not.toContain(staleId);
      const allRes = await borrower.get('/api/v1/bookings?role=borrowed');
      expect(asBookingList(allRes).items.find((item) => item.id === staleId)?.status).toBe(
        'EXPIRED',
      );
    });

    it('expires stale bookings through the sweep exactly once', async () => {
      const listing = await createPublishedListing(owner);
      const staleId = await insertBooking(
        listing.id,
        'PENDING',
        isoDaysFromNow(-2),
        isoDaysFromNow(1),
      );
      const service = ctx.app.get(BookingsService);
      // Scoped to this booking: the unfiltered sweep is the hourly
      // scheduler's job, and other e2e files share this database.
      expect(await service.expireStalePendingBookings({ id: { in: [staleId] } })).toBe(1);
      expect(await service.expireStalePendingBookings({ id: { in: [staleId] } })).toBe(0);
      expect(await countEvents(staleId, 'EXPIRED')).toBe(1);
    });
  });

  describe('blocking', () => {
    it('a blocked borrower gets the hidden-listing 404; a blocking borrower gets 409', async () => {
      const listing = await createPublishedListing(owner);
      // Owner blocks borrower: request answers like a hidden
      // listing, and nothing is created.
      expect((await owner.post(`/api/v1/users/${borrowerId}/block`, {})).status).toBe(200);
      try {
        const refused = await requestBooking(borrower, listing.id);
        expect(refused.status).toBe(404);
        expect(await ctx.prisma.booking.count({ where: { listingId: listing.id } })).toBe(0);
      } finally {
        await owner.delete(`/api/v1/users/${borrowerId}/block`, {});
      }
      // Borrower blocks owner: plain 409 so they can unblock.
      expect((await borrower.post(`/api/v1/users/${ownerId}/block`, {})).status).toBe(200);
      try {
        const refused = await requestBooking(borrower, listing.id);
        expect(refused.status).toBe(409);
        expect(refused.body.code).toBe('BLOCKED');
      } finally {
        await borrower.delete(`/api/v1/users/${ownerId}/block`, {});
      }
      // After unblocking, the request works again.
      const ok = await requestBooking(borrower, listing.id);
      expect(ok.status).toBe(201);
    });

    it('rechecks a borrower block after waiting for the listing lock', async () => {
      const listing = await createPublishedListing(owner);
      const notificationsBefore = await ctx.prisma.notification.count({
        where: { userId: ownerId, type: 'BOOKING_REQUESTED' },
      });
      const holder = await holdListingLock(listing.id);
      try {
        const requestPromise = requestBooking(borrower, listing.id);
        await waitForLockWaiters(ctx.prisma, 1);
        // The borrower blocks the owner while their own request
        // is queued; the final eligibility decision must see it.
        expect((await borrower.post(`/api/v1/users/${ownerId}/block`, {})).status).toBe(200);
        holder.release();
        const refused = await requestPromise;
        expect(refused.status).toBe(409);
        expect(refused.body.code).toBe('BLOCKED');
        expect(await ctx.prisma.booking.count({ where: { listingId: listing.id } })).toBe(0);
        expect(
          await ctx.prisma.bookingEvent.count({ where: { booking: { listingId: listing.id } } }),
        ).toBe(0);
        expect(
          await ctx.prisma.notification.count({
            where: { userId: ownerId, type: 'BOOKING_REQUESTED' },
          }),
        ).toBe(notificationsBefore);
      } finally {
        holder.release();
        await holder.done;
        await borrower.delete(`/api/v1/users/${ownerId}/block`, {});
      }
    });

    it('sees an unblock that commits while the request is queued', async () => {
      const listing = await createPublishedListing(owner);
      const holder = await holdListingLock(listing.id);
      try {
        const requestPromise = requestBooking(borrower, listing.id);
        await waitForLockWaiters(ctx.prisma, 1);
        expect((await owner.post(`/api/v1/users/${borrowerId}/block`, {})).status).toBe(200);
        expect((await owner.delete(`/api/v1/users/${borrowerId}/block`, {})).status).toBe(200);
        holder.release();
        const created = await requestPromise;
        expect(created.status).toBe(201);
        expect(await ctx.prisma.booking.count({ where: { listingId: listing.id } })).toBe(1);
      } finally {
        holder.release();
        await holder.done;
        await owner.delete(`/api/v1/users/${borrowerId}/block`, {});
      }
    });

    it('keeps a request that committed before the block', async () => {
      const listing = await createPublishedListing(owner);
      const created = await requestBookingOk(borrower, listing.id);
      expect((await owner.post(`/api/v1/users/${borrowerId}/block`, {})).status).toBe(200);
      try {
        const stored = await ctx.prisma.booking.findUniqueOrThrow({ where: { id: created.id } });
        expect(stored.status).toBe('PENDING');
        expect(await countEvents(created.id, 'REQUESTED')).toBe(1);
      } finally {
        await owner.delete(`/api/v1/users/${borrowerId}/block`, {});
      }
    });
  });
});
