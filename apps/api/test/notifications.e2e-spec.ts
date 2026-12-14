import { randomUUID } from 'node:crypto';
import {
  NOTIFICATIONS_TEST_PREFIX,
  TestClient,
  cleanupTestUsers,
  createAuthTestApp,
  registerClient,
  testEmail,
  type AuthTestApp,
  type TestResponse,
} from './auth-test-utils';
import { runScopedPrefix } from './test-db-setup';
import { NotificationsService } from '../src/notifications/notifications.service';

/**
 * Notifications e2e (blueprint §5.6, §15).
 *
 * Notifications are created in the same transaction as the booking
 * transition that causes them. Tests assert the exact notification
 * each transition produces, that a retried transition creates no
 * duplicate, that lists are own-only, that reading never marks
 * read, and that the pickup-reminder sweep sends exactly one
 * reminder per booking. Runs against the development database;
 * write tests use their own users (notifications-e2e- prefix).
 * Reminder rows created by the sweep test are deleted afterwards
 * (the sweep can also remind a seeded demo booking), so the
 * seeded notification counts stay exactly as seeded.
 */

const RUN = randomUUID().slice(0, 8);
const PASSWORD = 'TestPassword123456';

interface E2ENotification {
  id: string;
  userId: string;
  type: string;
  title: string;
  body: string;
  targetType: string | null;
  targetId: string | null;
  readAt: string | null;
  createdAt: string;
}

interface E2ENotificationList {
  notifications: E2ENotification[];
  unreadCount: number;
  total: number;
  page: number;
  limit: number;
}

interface E2EBookingBody {
  id: string;
  status: string;
  [key: string]: unknown;
}

function asBooking(res: TestResponse): E2EBookingBody {
  return res.body as unknown as E2EBookingBody;
}

function asList(res: TestResponse): E2ENotificationList {
  return res.body as unknown as E2ENotificationList;
}

/** ISO date at noon UTC, `days` from now (negative = past). */
function isoDaysFromNow(days: number): string {
  const date = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  date.setUTCHours(12, 0, 0, 0);
  return date.toISOString();
}

/** ISO date `hours` from now, at the current minutes. */
function isoHoursFromNow(hours: number): string {
  return new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();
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

describe('notifications e2e', () => {
  let ctx: AuthTestApp;
  let owner: TestClient;
  let borrower: TestClient;
  let other: TestClient;
  let categoryId: string;

  async function cleanupBookings(deleteUsers = false): Promise<void> {
    const listings = await ctx.prisma.listing.findMany({
      where: { owner: { email: { startsWith: runScopedPrefix(NOTIFICATIONS_TEST_PREFIX) } } },
      select: { id: true },
    });
    const ids = listings.map((listing) => listing.id);
    const bookings = await ctx.prisma.booking.findMany({
      where: { listingId: { in: ids } },
      select: { id: true },
    });
    const bookingIds = bookings.map((booking) => booking.id);
    await ctx.prisma.dispute.deleteMany({ where: { bookingId: { in: bookingIds } } });
    await ctx.prisma.booking.deleteMany({ where: { listingId: { in: ids } } });
    await ctx.prisma.listing.deleteMany({ where: { id: { in: ids } } });
    // Notifications for the test users cascade with the user rows.
    if (deleteUsers) await cleanupTestUsers(ctx.prisma, NOTIFICATIONS_TEST_PREFIX);
  }

  async function createPublishedListing(client: TestClient): Promise<{ id: string }> {
    const createRes = await client.post('/api/v1/listings', {
      title: `Phase7 Test Item ${RUN}`,
      description: 'A test listing created by the Phase 7 notifications e2e spec.',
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

  async function requestBookingOk(
    client: TestClient,
    listingId: string,
    overrides: Record<string, unknown> = {},
  ): Promise<E2EBookingBody> {
    const res = await client.post(
      `/api/v1/listings/${listingId}/bookings`,
      validRequestBody(overrides),
    );
    expect(res.status).toBe(201);
    return asBooking(res);
  }

  async function approveBookingOk(bookingId: string): Promise<E2EBookingBody> {
    const res = await owner.post(`/api/v1/bookings/${bookingId}/approve`, {});
    expect(res.status).toBe(200);
    return asBooking(res);
  }

  async function listOk(client: TestClient, query = ''): Promise<E2ENotificationList> {
    const res = await client.get(`/api/v1/notifications${query}`);
    expect(res.status).toBe(200);
    return asList(res);
  }

  async function countForBooking(
    client: TestClient,
    bookingId: string,
    type?: string,
  ): Promise<E2ENotification[]> {
    const list = await listOk(client, '?limit=50');
    return list.notifications.filter(
      (n) => n.targetId === bookingId && (type === undefined || n.type === type),
    );
  }

  beforeAll(async () => {
    ctx = await createAuthTestApp();
    owner = await registerClient(
      ctx.server,
      testEmail(NOTIFICATIONS_TEST_PREFIX),
      PASSWORD,
      'Notifications Owner',
    );
    borrower = await registerClient(
      ctx.server,
      testEmail(NOTIFICATIONS_TEST_PREFIX),
      PASSWORD,
      'Notifications Borrower',
    );
    other = await registerClient(
      ctx.server,
      testEmail(NOTIFICATIONS_TEST_PREFIX),
      PASSWORD,
      'Notifications Other',
    );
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

  test('a booking request notifies the owner, and only the owner', async () => {
    const listing = await createPublishedListing(owner);
    const booking = await requestBookingOk(borrower, listing.id);
    const ownerNotes = await countForBooking(owner, booking.id, 'BOOKING_REQUESTED');
    expect(ownerNotes).toHaveLength(1);
    expect(ownerNotes[0].title).toBe('New booking request');
    expect(ownerNotes[0].body).toContain('Notifications Borrower');
    const borrowerNotes = await countForBooking(borrower, booking.id);
    expect(borrowerNotes).toHaveLength(0);
  });

  test('approve notifies the borrower; reject notifies the borrower', async () => {
    const listing = await createPublishedListing(owner);
    const approved = await requestBookingOk(borrower, listing.id);
    await approveBookingOk(approved.id);
    const approveNotes = await countForBooking(borrower, approved.id, 'BOOKING_APPROVED');
    expect(approveNotes).toHaveLength(1);
    expect(approveNotes[0].title).toBe('Booking approved');

    // A second booking on the same listing and dates would be a
    // confirmed-overlap 409, so the reject case uses its own listing.
    const listing2 = await createPublishedListing(owner);
    const rejected = await requestBookingOk(borrower, listing2.id);
    const rejectRes = await owner.post(`/api/v1/bookings/${rejected.id}/reject`, {
      reason: 'I need it that weekend myself.',
    });
    expect(rejectRes.status).toBe(200);
    const rejectNotes = await countForBooking(borrower, rejected.id, 'BOOKING_REJECTED');
    expect(rejectNotes).toHaveLength(1);
    expect(rejectNotes[0].title).toBe('Booking rejected');
  });

  test('a retried approve creates no duplicate notification', async () => {
    const listing = await createPublishedListing(owner);
    const booking = await requestBookingOk(borrower, listing.id);
    const before = await listOk(borrower);
    await approveBookingOk(booking.id);
    const retry = await owner.post(`/api/v1/bookings/${booking.id}/approve`, {});
    expect(retry.status).toBe(409);
    const after = await listOk(borrower);
    expect(after.total).toBe(before.total + 1);
    expect(await countForBooking(borrower, booking.id, 'BOOKING_APPROVED')).toHaveLength(1);
  });

  test('return request notifies the owner; return confirmation notifies both', async () => {
    const listing = await createPublishedListing(owner);
    const booking = await requestBookingOk(borrower, listing.id);
    await approveBookingOk(booking.id);
    const ready = await owner.post(`/api/v1/bookings/${booking.id}/ready-for-pickup`, {
      conditionNotes: 'Ready to go.',
    });
    expect(ready.status).toBe(200);
    const collected = await borrower.post(`/api/v1/bookings/${booking.id}/confirm-pickup`, {
      note: 'Picked up.',
    });
    expect(collected.status).toBe(200);
    const requestReturn = await borrower.post(`/api/v1/bookings/${booking.id}/request-return`, {
      conditionNotes: 'Same condition.',
    });
    expect(requestReturn.status).toBe(200);
    expect(await countForBooking(owner, booking.id, 'RETURN_REQUESTED')).toHaveLength(1);
    const confirmReturn = await owner.post(`/api/v1/bookings/${booking.id}/confirm-return`, {
      conditionNotes: 'Checked, all good.',
    });
    expect(confirmReturn.status).toBe(200);
    expect(await countForBooking(borrower, booking.id, 'BOOKING_COMPLETED')).toHaveLength(1);
    expect(await countForBooking(owner, booking.id, 'BOOKING_COMPLETED')).toHaveLength(1);
  });

  test('opening a dispute notifies both participants', async () => {
    const listing = await createPublishedListing(owner);
    const booking = await requestBookingOk(borrower, listing.id);
    await approveBookingOk(booking.id);
    const dispute = await borrower.post(`/api/v1/bookings/${booking.id}/disputes`, {
      reason: 'The item was damaged on arrival.',
    });
    expect(dispute.status).toBe(201);
    expect(await countForBooking(borrower, booking.id, 'DISPUTE_UPDATED')).toHaveLength(1);
    expect(await countForBooking(owner, booking.id, 'DISPUTE_UPDATED')).toHaveLength(1);
  });

  test('the list is own-only, unreadOnly filters, and reading never marks read', async () => {
    const listing = await createPublishedListing(owner);
    const booking = await requestBookingOk(borrower, listing.id);
    const ownerList = await listOk(owner);
    expect(ownerList.notifications.some((n) => n.targetId === booking.id)).toBe(true);
    expect(ownerList.unreadCount).toBeGreaterThanOrEqual(1);
    const otherList = await listOk(other);
    expect(otherList.notifications.some((n) => n.targetId === booking.id)).toBe(false);
    // Reading the list twice changes nothing.
    const first = await listOk(owner);
    const second = await listOk(owner);
    expect(second.unreadCount).toBe(first.unreadCount);
    expect(second.notifications.find((n) => n.targetId === booking.id)?.readAt).toBeNull();
    // unreadOnly shows only the unread ones.
    const unread = await listOk(owner, '?unreadOnly=true');
    expect(unread.notifications.every((n) => n.readAt === null)).toBe(true);
    expect(unread.notifications.some((n) => n.targetId === booking.id)).toBe(true);
  });

  test('mark one read, mark all read, and another user’s notification is 404', async () => {
    const listing = await createPublishedListing(owner);
    const booking = await requestBookingOk(borrower, listing.id);
    const ownerList = await listOk(owner);
    const target = ownerList.notifications.find((n) => n.targetId === booking.id);
    expect(target).toBeDefined();
    const targetId = target?.id as string;
    const unreadBefore = ownerList.unreadCount;
    // Another user cannot mark it read.
    const stranger = await other.post(`/api/v1/notifications/${targetId}/read`, {});
    expect(stranger.status).toBe(404);
    const unknown = await owner.post(`/api/v1/notifications/${randomUUID()}/read`, {});
    expect(unknown.status).toBe(404);
    // Mark one read: idempotent, and the count drops by one.
    const marked = await owner.post(`/api/v1/notifications/${targetId}/read`, {});
    expect(marked.status).toBe(200);
    const afterOne = await listOk(owner);
    expect(afterOne.unreadCount).toBe(unreadBefore - 1);
    const again = await owner.post(`/api/v1/notifications/${targetId}/read`, {});
    expect(again.status).toBe(200);
    const afterAgain = await listOk(owner);
    expect(afterAgain.unreadCount).toBe(unreadBefore - 1);
    // Mark all read.
    const all = await owner.post('/api/v1/notifications/read-all', {});
    expect(all.status).toBe(200);
    const afterAll = await listOk(owner);
    expect(afterAll.unreadCount).toBe(0);
    expect(afterAll.notifications.every((n) => n.readAt !== null)).toBe(true);
  });

  test('a guest gets 401 on the notifications endpoints', async () => {
    const guest = new TestClient(ctx.server);
    expect((await guest.get('/api/v1/notifications')).status).toBe(401);
    expect((await guest.post('/api/v1/notifications/read-all', {})).status).toBe(401);
    expect((await guest.post(`/api/v1/notifications/${randomUUID()}/read`, {})).status).toBe(401);
  });

  test('pickup reminder: the sweep twice sends exactly one reminder per booking', async () => {
    const service = ctx.app.get(NotificationsService);
    const startedAt = new Date();
    try {
      const listing = await createPublishedListing(owner);
      // Starts in ~12 hours: inside the 24-hour reminder window.
      const booking = await requestBookingOk(borrower, listing.id, {
        startAt: isoHoursFromNow(12),
        endAt: isoHoursFromNow(36),
      });
      await approveBookingOk(booking.id);
      const first = await service.sendPickupReminders();
      expect(first.sent).toBeGreaterThanOrEqual(1);
      const second = await service.sendPickupReminders();
      expect(second.sent).toBe(0);
      const reminders = await countForBooking(borrower, booking.id, 'PICKUP_REMINDER');
      expect(reminders).toHaveLength(1);
      expect(reminders[0].title).toBe('Pickup reminder');

      // A booking starting in 3 days gets no reminder.
      const farListing = await createPublishedListing(owner);
      const far = await requestBookingOk(borrower, farListing.id, {
        startAt: isoDaysFromNow(3),
        endAt: isoDaysFromNow(6),
      });
      await approveBookingOk(far.id);
      await service.sendPickupReminders();
      expect(await countForBooking(borrower, far.id, 'PICKUP_REMINDER')).toHaveLength(0);
    } finally {
      // The sweep can also remind a seeded demo booking; remove
      // every reminder it created so seeded counts stay exact.
      await ctx.prisma.notification.deleteMany({
        where: { type: 'PICKUP_REMINDER', createdAt: { gte: startedAt } },
      });
    }
  });
});
