import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { BookingEventType } from '../src/generated/prisma/client';
import {
  HANDOVER_TEST_PREFIX,
  TestClient,
  cleanupTestUsers,
  createAuthTestApp,
  registerClient,
  grantAdminMfa,
  testEmail,
  type AuthTestApp,
  type TestResponse,
} from './auth-test-utils';
import { runScopedPrefix } from './test-db-setup';

/**
 * Handover, return and dispute e2e (blueprint §5.5, §5.8, §11.4).
 *
 * Runs against the development database (seeded demo data). Write
 * tests use their own users (handover-e2e- prefix), their own
 * listing per test, and clean up after themselves — including
 * disputes (Restrict on delete) and evidence files. Seed rows are
 * never modified.
 */

const RUN = randomUUID().slice(0, 8);

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

interface E2EBookingEvent {
  id: string;
  eventType: string;
  fromStatus: string | null;
  toStatus: string | null;
  actor: { id: string; displayName: string } | null;
  note: string | null;
  createdAt: string;
}

interface E2EHandover {
  ownerConfirmedAt: string | null;
  borrowerConfirmedAt: string | null;
  conditionNotes: string | null;
}

interface E2EReturnRecord {
  borrowerRequestedAt: string | null;
  ownerConfirmedAt: string | null;
  conditionNotes: string | null;
}

interface E2EDispute {
  id: string;
  reason: string;
  description: string | null;
  status: string;
  resolution: string | null;
  openedBy: { id: string; displayName: string };
  resolvedBy: { id: string; displayName: string } | null;
  resolvedAt: string | null;
  createdAt: string;
}

interface E2EEvidence {
  id: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
  url: string;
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
  returnedAt: string | null;
  createdAt: string;
  listing: {
    id: string;
    slug: string;
    title: string;
    includedAccessories: string | null;
    images: Array<{ id: string; url: string }>;
  };
  owner: { id: string; displayName: string; approximateArea: string | null };
  borrower: { id: string; displayName: string; approximateArea: string | null };
  events: E2EBookingEvent[];
  handover: E2EHandover | null;
  returnRecord: E2EReturnRecord | null;
  disputes: E2EDispute[];
  evidence: E2EEvidence[];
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

describe('handover, return and disputes e2e', () => {
  let ctx: AuthTestApp;
  let owner: TestClient;
  let borrower: TestClient;
  let other: TestClient;
  let ownerId: string;
  let borrowerId: string;
  let categoryId: string;

  async function cleanupBookings(deleteUsers = false): Promise<void> {
    const listings = await ctx.prisma.listing.findMany({
      where: { owner: { email: { startsWith: runScopedPrefix(HANDOVER_TEST_PREFIX) } } },
      select: { id: true },
    });
    const ids = listings.map((listing) => listing.id);
    const bookings = await ctx.prisma.booking.findMany({
      where: { listingId: { in: ids } },
      select: { id: true },
    });
    const bookingIds = bookings.map((booking) => booking.id);
    // Disputes restrict booking deletion; evidence rows have no
    // database foreign key, so remove both before the bookings.
    await ctx.prisma.dispute.deleteMany({ where: { bookingId: { in: bookingIds } } });
    const evidence = await ctx.prisma.attachment.findMany({
      where: { targetType: 'BOOKING', targetId: { in: bookingIds } },
      select: { storageKey: true },
    });
    for (const row of evidence) {
      await rm(join(process.cwd(), 'uploads', row.storageKey), { force: true }).catch(
        () => undefined,
      );
    }
    await ctx.prisma.attachment.deleteMany({
      where: { targetType: 'BOOKING', targetId: { in: bookingIds } },
    });
    await ctx.prisma.booking.deleteMany({ where: { listingId: { in: ids } } });
    await ctx.prisma.listing.deleteMany({ where: { id: { in: ids } } });
    // Attachments reference their uploader with onDelete: Restrict, and
    // the polymorphic target has no database foreign key, so an evidence
    // row can outlive its booking and then block user deletion forever
    // (three such orphans accumulated in the dev database during the
    // Phase 8 gates runs). Before the final user cleanup, remove every
    // attachment uploaded by a test user of this spec (and its file).
    if (deleteUsers) {
      const orphaned = await ctx.prisma.attachment.findMany({
        where: { uploader: { email: { startsWith: runScopedPrefix(HANDOVER_TEST_PREFIX) } } },
        select: { storageKey: true },
      });
      for (const row of orphaned) {
        await rm(join(process.cwd(), 'uploads', row.storageKey), { force: true }).catch(
          () => undefined,
        );
      }
      await ctx.prisma.attachment.deleteMany({
        where: { uploader: { email: { startsWith: runScopedPrefix(HANDOVER_TEST_PREFIX) } } },
      });
      await cleanupTestUsers(ctx.prisma, HANDOVER_TEST_PREFIX);
    }
  }

  async function createPublishedListing(client: TestClient): Promise<{ id: string; slug: string }> {
    const createRes = await client.post('/api/v1/listings', {
      title: `Phase6 Test Item ${RUN}`,
      description: 'A test listing created by the Phase 6 e2e spec.',
      categoryId,
      condition: 'GOOD',
      lendingMode: 'FREE',
      pickupArea: 'Dhanmondi, Dhaka',
      includedAccessories: 'Charger and carry case.',
    });
    expect(createRes.status).toBe(201);
    const listing = createRes.body as unknown as { id: string; slug: string };
    const publishRes = await client.post(`/api/v1/listings/${listing.id}/publish`, {});
    expect(publishRes.status).toBe(200);
    return listing;
  }

  async function requestBookingOk(client: TestClient, listingId: string): Promise<E2EBookingBody> {
    const res = await client.post(`/api/v1/listings/${listingId}/bookings`, validRequestBody());
    expect(res.status).toBe(201);
    return asBooking(res);
  }

  async function approveBookingOk(bookingId: string): Promise<E2EBookingBody> {
    const res = await owner.post(`/api/v1/bookings/${bookingId}/approve`, {});
    expect(res.status).toBe(200);
    return asBooking(res);
  }

  async function driveToReady(bookingId: string): Promise<E2EBookingBody> {
    const current = await getBooking(owner, bookingId);
    if (current.status === 'PENDING') {
      await approveBookingOk(bookingId);
    } else if (current.status !== 'APPROVED') {
      throw new Error(`cannot drive to READY_FOR_PICKUP from ${current.status}`);
    }
    const res = await owner.post(`/api/v1/bookings/${bookingId}/ready-for-pickup`, {
      conditionNotes: 'Lens cap on, battery charged.',
    });
    expect(res.status).toBe(200);
    return asBooking(res);
  }

  async function driveToActive(bookingId: string): Promise<E2EBookingBody> {
    const current = await getBooking(owner, bookingId);
    if (current.status === 'PENDING' || current.status === 'APPROVED') {
      await driveToReady(bookingId);
    } else if (current.status !== 'READY_FOR_PICKUP') {
      throw new Error(`cannot drive to ACTIVE from ${current.status}`);
    }
    const res = await borrower.post(`/api/v1/bookings/${bookingId}/confirm-pickup`, {
      note: 'Picked up at the agreed point.',
    });
    expect(res.status).toBe(200);
    return asBooking(res);
  }

  async function driveToReturnRequested(bookingId: string): Promise<E2EBookingBody> {
    const current = await getBooking(owner, bookingId);
    if (current.status !== 'ACTIVE') await driveToActive(bookingId);
    const res = await borrower.post(`/api/v1/bookings/${bookingId}/request-return`, {
      conditionNotes: 'Returned in the same condition as borrowed.',
    });
    expect(res.status).toBe(200);
    return asBooking(res);
  }

  async function getBooking(client: TestClient, bookingId: string): Promise<E2EBookingBody> {
    const res = await client.get(`/api/v1/bookings/${bookingId}`);
    expect(res.status).toBe(200);
    return asBooking(res);
  }

  beforeAll(async () => {
    ctx = await createAuthTestApp();
    owner = await registerClient(
      ctx.server,
      testEmail(HANDOVER_TEST_PREFIX),
      'TestPassword123456',
      'Handover Owner',
    );
    borrower = await registerClient(
      ctx.server,
      testEmail(HANDOVER_TEST_PREFIX),
      'TestPassword123456',
      'Handover Borrower',
    );
    other = await registerClient(
      ctx.server,
      testEmail(HANDOVER_TEST_PREFIX),
      'TestPassword123456',
      'Handover Other',
    );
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
    await cleanupBookings(true);
    await ctx.app.close();
  });

  beforeEach(() => {
    // The booking-evidence limit (60/min/IP) is shared by every
    // upload in this suite; reset it between cases.
    ctx.rateLimits.clear();
  });

  afterEach(async () => {
    await cleanupBookings();
  });

  it('accepts a damage report after early return and rebooking', async () => {
    const item = await createPublishedListing(owner);
    const first = await requestBookingOk(borrower, item.id);
    await driveToReturnRequested(first.id);
    expect((await owner.post(`/api/v1/bookings/${first.id}/confirm-return`, {})).status).toBe(200);
    const next = await requestBookingOk(other, item.id);
    await approveBookingOk(next.id);
    const response = await owner.post(`/api/v1/bookings/${first.id}/disputes`, {
      reason: 'Damage discovered during inspection after early return',
    });
    expect((await getBooking(owner, next.id)).status).toBe('APPROVED');
    expect(response.status).toBe(201);
    expect(await ctx.prisma.dispute.count({ where: { bookingId: first.id } })).toBe(1);
  }, 30000);

  it('keeps the original return time when a later case is resolved', async () => {
    const item = await createPublishedListing(owner);
    const first = await requestBookingOk(borrower, item.id);
    await driveToReturnRequested(first.id);
    expect((await owner.post(`/api/v1/bookings/${first.id}/confirm-return`, {})).status).toBe(200);
    const where = { id: first.id };
    const original = (await ctx.prisma.booking.findUniqueOrThrow({ where })).completedAt;
    expect(original).not.toBeNull();
    const r = await owner.post(`/api/v1/bookings/${first.id}/disputes`, {
      reason: 'Scratch after return',
    });
    expect(r.status).toBe(201);
    const d = await ctx.prisma.dispute.findFirstOrThrow({ where: { bookingId: first.id } });
    const staffId = ((await other.get('/api/v1/users/me')).body as { id: string }).id;
    await ctx.prisma.user.update({ where: { id: staffId }, data: { role: 'MODERATOR' } });
    await grantAdminMfa(ctx.prisma, staffId);
    try {
      const decision = await other.patch(`/api/v1/admin/disputes/${d.id}`, {
        resolution: 'NO_VIOLATION',
        bookingOutcome: 'COMPLETED',
        resolutionNote: 'Wear was documented on pickup.',
      });
      expect(decision.status).toBe(200);
      expect((await ctx.prisma.booking.findUniqueOrThrow({ where })).completedAt).toEqual(original);
    } finally {
      await ctx.prisma.user.update({ where: { id: staffId }, data: { role: 'USER' } });
    }
  }, 30000);

  it('rechecks a member block after waiting for the listing lock', async () => {
    const item = await createPublishedListing(owner);
    let pending!: ReturnType<typeof borrower.post>;
    await ctx.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM listings WHERE id = ${item.id}::uuid FOR UPDATE`;
        pending = borrower.post(`/api/v1/listings/${item.id}/bookings`, validRequestBody());
        let waiting = false;
        for (let i = 0; i < 100; i++) {
          const rows = await ctx.prisma.$queryRaw<{ waiting: boolean }[]>`
          SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
            AND wait_event_type = 'Lock' AND query ILIKE '%listings%') AS waiting`;
          if (rows[0].waiting) {
            waiting = true;
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        expect(waiting).toBe(true);
        expect((await owner.post(`/api/v1/users/${borrowerId}/block`, {})).status).toBe(200);
      },
      { timeout: 15000 },
    );
    try {
      expect((await pending).status).toBe(404);
      expect(await ctx.prisma.booking.count({ where: { listingId: item.id } })).toBe(0);
    } finally {
      await owner.delete(`/api/v1/users/${borrowerId}/block`, {});
    }
  }, 30000);

  it('lets a later booking be approved after a post-return dispute opens', async () => {
    const item = await createPublishedListing(owner);
    const first = await requestBookingOk(borrower, item.id);
    await driveToReturnRequested(first.id);
    expect((await owner.post(`/api/v1/bookings/${first.id}/confirm-return`, {})).status).toBe(200);
    const dispute = await owner.post(`/api/v1/bookings/${first.id}/disputes`, {
      reason: 'Damage discovered during inspection after early return',
    });
    expect(dispute.status).toBe(201);
    const disputed = asBooking(dispute);
    expect(disputed.status).toBe('DISPUTED');
    expect(disputed.returnedAt).not.toBeNull();
    expect(disputed.disputes).toHaveLength(1);
    expect(disputed.disputes[0].status).toBe('OPEN');
    // Evidence stays available to participants on the open
    // post-return case, and both participants were notified.
    expect((await owner.attachEvidence(first.id, PNG_1X1, 'damage.png')).status).toBe(201);
    expect(
      await ctx.prisma.notification.count({
        where: { type: 'DISPUTE_UPDATED', targetType: 'BOOKING', targetId: first.id },
      }),
    ).toBe(2);
    // The returned item can be booked again for the same dates;
    // only the later booking occupies the availability ranges.
    const next = await requestBookingOk(other, item.id);
    await approveBookingOk(next.id);
    expect((await getBooking(owner, next.id)).status).toBe('APPROVED');
    const availability = await owner.get(`/api/v1/listings/${item.id}/availability`);
    expect(availability.status).toBe(200);
    const ranges = (availability.body as unknown as { bookedRanges: unknown[] }).bookedRanges;
    expect(ranges).toEqual([{ startAt: next.startAt, endAt: next.endAt }]);
    expect(await ctx.prisma.dispute.count({ where: { bookingId: first.id } })).toBe(1);
  }, 30000);

  it('accepts a post-return dispute and a later approval concurrently', async () => {
    const item = await createPublishedListing(owner);
    const first = await requestBookingOk(borrower, item.id);
    await driveToReturnRequested(first.id);
    expect((await owner.post(`/api/v1/bookings/${first.id}/confirm-return`, {})).status).toBe(200);
    const next = await requestBookingOk(other, item.id);
    const [dispute, approval] = await Promise.all([
      owner.post(`/api/v1/bookings/${first.id}/disputes`, {
        reason: 'Damage discovered during inspection after early return',
      }),
      owner.post(`/api/v1/bookings/${next.id}/approve`, {}),
    ]);
    expect(dispute.status).toBe(201);
    expect(approval.status).toBe(200);
    expect((await getBooking(owner, next.id)).status).toBe('APPROVED');
    expect(await ctx.prisma.dispute.count({ where: { bookingId: first.id } })).toBe(1);
    expect(
      await ctx.prisma.bookingEvent.count({
        where: { bookingId: first.id, eventType: 'DISPUTED' },
      }),
    ).toBe(1);
  }, 30000);

  it('keeps repeat post-return complaints inside the original window', async () => {
    const item = await createPublishedListing(owner);
    const first = await requestBookingOk(borrower, item.id);
    await driveToReturnRequested(first.id);
    expect((await owner.post(`/api/v1/bookings/${first.id}/confirm-return`, {})).status).toBe(200);
    // The return happened six days ago; the case is opened and
    // resolved inside the window, then a repeat complaint is
    // still accepted because the window never restarted.
    const returnedAt = new Date(Date.now() - 6 * 24 * 60 * 60 * 1000);
    await ctx.prisma.booking.update({
      where: { id: first.id },
      data: { returnedAt, completedAt: returnedAt },
    });
    await ctx.prisma.returnRecord.update({
      where: { bookingId: first.id },
      data: { ownerConfirmedAt: returnedAt },
    });
    const staffId = ((await other.get('/api/v1/users/me')).body as { id: string }).id;
    await ctx.prisma.user.update({ where: { id: staffId }, data: { role: 'MODERATOR' } });
    await grantAdminMfa(ctx.prisma, staffId);
    try {
      for (const reason of ['Scratch after return', 'Second scratch found later']) {
        const opened = await owner.post(`/api/v1/bookings/${first.id}/disputes`, { reason });
        expect(opened.status).toBe(201);
        const dispute = await ctx.prisma.dispute.findFirstOrThrow({
          where: { bookingId: first.id, status: 'OPEN' },
        });
        const decision = await other.patch(`/api/v1/admin/disputes/${dispute.id}`, {
          resolution: 'NO_VIOLATION',
          bookingOutcome: 'COMPLETED',
          resolutionNote: 'Wear was documented on pickup.',
        });
        expect(decision.status).toBe(200);
        const stored = await ctx.prisma.booking.findUniqueOrThrow({ where: { id: first.id } });
        expect(stored.status).toBe('COMPLETED');
        expect(stored.completedAt).toEqual(returnedAt);
        expect(stored.returnedAt).toEqual(returnedAt);
        expect(
          await ctx.prisma.auditLog.count({
            where: { action: 'DISPUTE_RESOLVED', targetId: dispute.id },
          }),
        ).toBe(1);
      }
      // Once the original seven days have passed, repeated
      // decisions cannot reopen the window.
      const expiredAt = new Date(Date.now() - (7 * 24 * 60 * 60 + 1) * 1000);
      await ctx.prisma.booking.update({
        where: { id: first.id },
        data: { returnedAt: expiredAt, completedAt: expiredAt },
      });
      const late = await owner.post(`/api/v1/bookings/${first.id}/disputes`, {
        reason: 'Too late',
      });
      expect(late.status).toBe(409);
      expect(await ctx.prisma.dispute.count({ where: { bookingId: first.id } })).toBe(2);
    } finally {
      await ctx.prisma.user.update({ where: { id: staffId }, data: { role: 'USER' } });
    }
  }, 30000);

  describe('the full handover and return lifecycle', () => {
    it('approves, marks ready, collects, requests and confirms the return', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);

      const approved = await approveBookingOk(booking.id);
      expect(approved.status).toBe('APPROVED');
      expect(approved.approvedAt).not.toBeNull();
      // Approval creates the handover checklist; nothing is
      // confirmed on it yet.
      expect(approved.handover).not.toBeNull();
      expect(approved.handover?.ownerConfirmedAt).toBeNull();
      expect(approved.handover?.borrowerConfirmedAt).toBeNull();
      expect(approved.handover?.conditionNotes).toBeNull();
      expect(approved.listing.includedAccessories).toBe('Charger and carry case.');

      const ready = await owner.post(`/api/v1/bookings/${booking.id}/ready-for-pickup`, {
        conditionNotes: 'Lens cap on, battery charged.',
      });
      expect(ready.status).toBe(200);
      const readyBooking = asBooking(ready);
      expect(readyBooking.status).toBe('READY_FOR_PICKUP');
      expect(readyBooking.handover?.ownerConfirmedAt).not.toBeNull();
      expect(readyBooking.handover?.borrowerConfirmedAt).toBeNull();
      expect(readyBooking.handover?.conditionNotes).toBe('Lens cap on, battery charged.');
      expect(readyBooking.events).toHaveLength(3);
      expect(readyBooking.events[2].eventType).toBe('READY_FOR_PICKUP');
      expect(readyBooking.events[2].actor?.id).toBe(ownerId);
      expect(readyBooking.events[2].note).toBe('Lens cap on, battery charged.');

      const collected = await borrower.post(`/api/v1/bookings/${booking.id}/confirm-pickup`, {
        note: 'Picked up at the agreed point.',
      });
      expect(collected.status).toBe(200);
      const active = asBooking(collected);
      expect(active.status).toBe('ACTIVE');
      expect(active.handover?.borrowerConfirmedAt).not.toBeNull();
      expect(active.events).toHaveLength(4);
      expect(active.events[3].eventType).toBe('COLLECTED');
      expect(active.events[3].actor?.id).toBe(borrowerId);
      expect(active.events[3].note).toBe('Picked up at the agreed point.');

      const requested = await borrower.post(`/api/v1/bookings/${booking.id}/request-return`, {
        conditionNotes: 'Returned in the same condition as borrowed.',
      });
      expect(requested.status).toBe(200);
      const returnRequested = asBooking(requested);
      expect(returnRequested.status).toBe('RETURN_REQUESTED');
      expect(returnRequested.returnRecord).not.toBeNull();
      expect(returnRequested.returnRecord?.borrowerRequestedAt).not.toBeNull();
      expect(returnRequested.returnRecord?.ownerConfirmedAt).toBeNull();
      expect(returnRequested.returnRecord?.conditionNotes).toBe(
        'Returned in the same condition as borrowed.',
      );
      expect(returnRequested.events).toHaveLength(5);
      expect(returnRequested.events[4].eventType).toBe('RETURN_REQUESTED');

      const confirmed = await owner.post(`/api/v1/bookings/${booking.id}/confirm-return`, {
        note: 'Checked — all good.',
      });
      expect(confirmed.status).toBe(200);
      const completed = asBooking(confirmed);
      expect(completed.status).toBe('COMPLETED');
      expect(completed.completedAt).not.toBeNull();
      expect(completed.returnRecord?.ownerConfirmedAt).not.toBeNull();
      // Exactly one completion event (the seed's 38-event layout;
      // RETURN_CONFIRMED is legacy-only).
      expect(completed.events).toHaveLength(6);
      expect(completed.events[5].eventType).toBe('COMPLETED');
      expect(completed.events[5].fromStatus).toBe('RETURN_REQUESTED');
      expect(completed.events[5].actor?.id).toBe(ownerId);
      expect(completed.events[5].note).toBe('Checked — all good.');
      expect(
        completed.events.filter((event) => event.eventType === 'RETURN_CONFIRMED'),
      ).toHaveLength(0);
      expect(completed.events.filter((event) => event.eventType === 'COMPLETED')).toHaveLength(1);

      // The database agrees: one handover, one return record,
      // six events, coherent timestamps.
      const handoverRow = await ctx.prisma.handover.findUnique({
        where: { bookingId: booking.id },
      });
      expect(handoverRow?.ownerConfirmedAt).not.toBeNull();
      expect(handoverRow?.borrowerConfirmedAt).not.toBeNull();
      const returnRow = await ctx.prisma.returnRecord.findUnique({
        where: { bookingId: booking.id },
      });
      expect(returnRow?.borrowerRequestedAt).not.toBeNull();
      expect(returnRow?.ownerConfirmedAt).not.toBeNull();
      expect(await ctx.prisma.bookingEvent.count({ where: { bookingId: booking.id } })).toBe(6);
    });

    it('lets either participant cancel from READY_FOR_PICKUP', async () => {
      const firstListing = await createPublishedListing(owner);
      const first = await requestBookingOk(borrower, firstListing.id);
      await driveToReady(first.id);
      const ownerCancel = await owner.post(`/api/v1/bookings/${first.id}/cancel`, {
        reason: 'Item is damaged.',
      });
      expect(ownerCancel.status).toBe(200);
      expect(asBooking(ownerCancel).status).toBe('CANCELLED');

      const secondListing = await createPublishedListing(owner);
      const second = await requestBookingOk(borrower, secondListing.id);
      await driveToReady(second.id);
      const borrowerCancel = await borrower.post(`/api/v1/bookings/${second.id}/cancel`, {
        reason: 'Cannot pick up after all.',
      });
      expect(borrowerCancel.status).toBe(200);
      expect(asBooking(borrowerCancel).status).toBe('CANCELLED');
    });
  });

  describe('concurrent handover and return transitions (correction A2)', () => {
    async function countEvents(bookingId: string, eventType?: BookingEventType): Promise<number> {
      return ctx.prisma.bookingEvent.count({
        where: { bookingId, ...(eventType !== undefined ? { eventType } : {}) },
      });
    }

    it('duplicate ready-for-pickup leaves one event and one handover confirmation', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      await approveBookingOk(booking.id);
      const results = await Promise.allSettled([
        owner.post(`/api/v1/bookings/${booking.id}/ready-for-pickup`, {
          conditionNotes: 'Lens cap on.',
        }),
        owner.post(`/api/v1/bookings/${booking.id}/ready-for-pickup`, {
          conditionNotes: 'Lens cap on.',
        }),
      ]);
      const statuses = results.map((result) =>
        result.status === 'fulfilled' ? result.value.status : 'rejected',
      );
      expect(statuses.sort()).toEqual([200, 409]);
      const stored = await ctx.prisma.booking.findUnique({ where: { id: booking.id } });
      expect(stored?.status).toBe('READY_FOR_PICKUP');
      expect(await countEvents(booking.id, 'READY_FOR_PICKUP')).toBe(1);
      const handover = await ctx.prisma.handover.findUnique({ where: { bookingId: booking.id } });
      expect(handover?.ownerConfirmedAt).not.toBeNull();
    });

    it('duplicate pickup leaves one COLLECTED event', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      await driveToReady(booking.id);
      const results = await Promise.allSettled([
        borrower.post(`/api/v1/bookings/${booking.id}/confirm-pickup`, { note: 'Got it.' }),
        borrower.post(`/api/v1/bookings/${booking.id}/confirm-pickup`, { note: 'Got it.' }),
      ]);
      const statuses = results.map((result) =>
        result.status === 'fulfilled' ? result.value.status : 'rejected',
      );
      expect(statuses.sort()).toEqual([200, 409]);
      const stored = await ctx.prisma.booking.findUnique({ where: { id: booking.id } });
      expect(stored?.status).toBe('ACTIVE');
      expect(await countEvents(booking.id, 'COLLECTED')).toBe(1);
    });

    it('duplicate return request leaves one event and one notification', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      await driveToActive(booking.id);
      const results = await Promise.allSettled([
        borrower.post(`/api/v1/bookings/${booking.id}/request-return`, {
          conditionNotes: 'Same condition.',
        }),
        borrower.post(`/api/v1/bookings/${booking.id}/request-return`, {
          conditionNotes: 'Same condition.',
        }),
      ]);
      const statuses = results.map((result) =>
        result.status === 'fulfilled' ? result.value.status : 'rejected',
      );
      expect(statuses.sort()).toEqual([200, 409]);
      const stored = await ctx.prisma.booking.findUnique({ where: { id: booking.id } });
      expect(stored?.status).toBe('RETURN_REQUESTED');
      expect(await countEvents(booking.id, 'RETURN_REQUESTED')).toBe(1);
      expect(
        await ctx.prisma.notification.count({
          where: { userId: ownerId, type: 'RETURN_REQUESTED', targetId: booking.id },
        }),
      ).toBe(1);
    });

    it('duplicate return confirmation leaves one COMPLETED event', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      await driveToReturnRequested(booking.id);
      const results = await Promise.allSettled([
        owner.post(`/api/v1/bookings/${booking.id}/confirm-return`, { note: 'All good.' }),
        owner.post(`/api/v1/bookings/${booking.id}/confirm-return`, { note: 'All good.' }),
      ]);
      const statuses = results.map((result) =>
        result.status === 'fulfilled' ? result.value.status : 'rejected',
      );
      expect(statuses.sort()).toEqual([200, 409]);
      const stored = await ctx.prisma.booking.findUnique({ where: { id: booking.id } });
      expect(stored?.status).toBe('COMPLETED');
      expect(stored?.completedAt).not.toBeNull();
      expect(await countEvents(booking.id, 'COMPLETED')).toBe(1);
    });

    it('cancel versus pickup leaves exactly one outcome', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      await driveToReady(booking.id);
      const results = await Promise.allSettled([
        borrower.post(`/api/v1/bookings/${booking.id}/cancel`, { reason: 'Cannot pick up.' }),
        borrower.post(`/api/v1/bookings/${booking.id}/confirm-pickup`, { note: 'Got it.' }),
      ]);
      const statuses = results.map((result) =>
        result.status === 'fulfilled' ? result.value.status : 'rejected',
      );
      expect(statuses.sort()).toEqual([200, 409]);
      const stored = await ctx.prisma.booking.findUnique({ where: { id: booking.id } });
      const cancelled = await countEvents(booking.id, 'CANCELLED');
      const collected = await countEvents(booking.id, 'COLLECTED');
      expect(cancelled + collected).toBe(1);
      expect(stored?.status).toBe(cancelled === 1 ? 'CANCELLED' : 'ACTIVE');
    });

    it('dispute versus return confirmation leaves exactly one outcome', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      await driveToReturnRequested(booking.id);
      const results = await Promise.allSettled([
        borrower.post(`/api/v1/bookings/${booking.id}/disputes`, {
          reason: 'Item arrived damaged',
          description: 'A crack on the side.',
        }),
        owner.post(`/api/v1/bookings/${booking.id}/confirm-return`, { note: 'All good.' }),
      ]);
      const statuses = results.map((result) =>
        result.status === 'fulfilled' ? result.value.status : 'rejected',
      );
      // The dispute creation returns 201, the return
      // confirmation 200; exactly one of the two succeeds.
      expect(statuses.sort()).toEqual([201, 409]);
      const stored = await ctx.prisma.booking.findUnique({ where: { id: booking.id } });
      const disputed = await countEvents(booking.id, 'DISPUTED');
      const completed = await countEvents(booking.id, 'COMPLETED');
      expect(disputed + completed).toBe(1);
      if (disputed === 1) {
        expect(stored?.status).toBe('DISPUTED');
        expect(
          await ctx.prisma.dispute.count({ where: { bookingId: booking.id, status: 'OPEN' } }),
        ).toBe(1);
      } else {
        expect(stored?.status).toBe('COMPLETED');
        expect(await ctx.prisma.dispute.count({ where: { bookingId: booking.id } })).toBe(0);
      }
    });
  });

  describe('wrong actor and wrong order', () => {
    it('rejects impersonation with 403 and strangers with 404', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      await approveBookingOk(booking.id);

      // Borrower cannot do the owner's step, owner cannot do
      // the borrower's step.
      expect(
        (await borrower.post(`/api/v1/bookings/${booking.id}/ready-for-pickup`, {})).status,
      ).toBe(403);
      await driveToReady(booking.id);
      expect((await owner.post(`/api/v1/bookings/${booking.id}/confirm-pickup`, {})).status).toBe(
        403,
      );
      await driveToActive(booking.id);
      expect((await owner.post(`/api/v1/bookings/${booking.id}/request-return`, {})).status).toBe(
        403,
      );
      await driveToReturnRequested(booking.id);
      expect(
        (await borrower.post(`/api/v1/bookings/${booking.id}/confirm-return`, {})).status,
      ).toBe(403);

      // A stranger sees nothing at all.
      for (const action of [
        'ready-for-pickup',
        'confirm-pickup',
        'request-return',
        'confirm-return',
      ]) {
        expect((await other.post(`/api/v1/bookings/${booking.id}/${action}`, {})).status).toBe(404);
      }
      expect((await other.get(`/api/v1/bookings/${booking.id}`)).status).toBe(404);
    });

    it('rejects steps in the wrong order with 409 and no new event', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);

      const tooEarly = await borrower.post(`/api/v1/bookings/${booking.id}/confirm-pickup`, {});
      expect(tooEarly.status).toBe(409);
      expect(tooEarly.body.code).toBe('BOOKING_STATUS_INVALID');
      expect(await ctx.prisma.bookingEvent.count({ where: { bookingId: booking.id } })).toBe(1);

      await approveBookingOk(booking.id);
      const returnTooEarly = await borrower.post(
        `/api/v1/bookings/${booking.id}/request-return`,
        {},
      );
      expect(returnTooEarly.status).toBe(409);
      const confirmTooEarly = await owner.post(`/api/v1/bookings/${booking.id}/confirm-return`, {});
      expect(confirmTooEarly.status).toBe(409);
      // Still only REQUESTED + APPROVED.
      expect(await ctx.prisma.bookingEvent.count({ where: { bookingId: booking.id } })).toBe(2);
      expect((await getBooking(owner, booking.id)).status).toBe('APPROVED');
    });

    it('rejects repeated confirmations with 409 and exactly one event each', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      await approveBookingOk(booking.id);

      const firstReady = await owner.post(`/api/v1/bookings/${booking.id}/ready-for-pickup`, {});
      expect(firstReady.status).toBe(200);
      const secondReady = await owner.post(`/api/v1/bookings/${booking.id}/ready-for-pickup`, {});
      expect(secondReady.status).toBe(409);
      expect(
        await ctx.prisma.bookingEvent.count({
          where: { bookingId: booking.id, eventType: 'READY_FOR_PICKUP' },
        }),
      ).toBe(1);

      const firstCollect = await borrower.post(`/api/v1/bookings/${booking.id}/confirm-pickup`, {});
      expect(firstCollect.status).toBe(200);
      const secondCollect = await borrower.post(
        `/api/v1/bookings/${booking.id}/confirm-pickup`,
        {},
      );
      expect(secondCollect.status).toBe(409);
      expect(
        await ctx.prisma.bookingEvent.count({
          where: { bookingId: booking.id, eventType: 'COLLECTED' },
        }),
      ).toBe(1);

      await driveToReturnRequested(booking.id);
      const firstReturn = await owner.post(`/api/v1/bookings/${booking.id}/confirm-return`, {});
      expect(firstReturn.status).toBe(200);
      const secondReturn = await owner.post(`/api/v1/bookings/${booking.id}/confirm-return`, {});
      expect(secondReturn.status).toBe(409);
      expect(
        await ctx.prisma.bookingEvent.count({
          where: { bookingId: booking.id, eventType: 'COMPLETED' },
        }),
      ).toBe(1);
    });

    it('rejects a suspended owner with 401 and lets them act again once restored', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      await approveBookingOk(booking.id);
      await ctx.prisma.user.update({ where: { id: ownerId }, data: { status: 'SUSPENDED' } });
      // The existing session is dead too (Phase 3 behaviour).
      expect((await owner.post(`/api/v1/bookings/${booking.id}/ready-for-pickup`, {})).status).toBe(
        401,
      );
      await ctx.prisma.user.update({ where: { id: ownerId }, data: { status: 'ACTIVE' } });
      const res = await owner.post(`/api/v1/bookings/${booking.id}/ready-for-pickup`, {});
      expect(res.status).toBe(200);
      expect(asBooking(res).status).toBe('READY_FOR_PICKUP');
    });
  });

  describe('disputes', () => {
    it('opens a dispute from ACTIVE and blocks the booking', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      await driveToActive(booking.id);

      const res = await borrower.post(`/api/v1/bookings/${booking.id}/disputes`, {
        reason: 'Item arrived with a cracked casing',
        description: 'There is a visible crack that was not in the listing photos.',
      });
      expect(res.status).toBe(201);
      const disputed = asBooking(res);
      expect(disputed.status).toBe('DISPUTED');
      expect(disputed.disputes).toHaveLength(1);
      expect(disputed.disputes[0].reason).toBe('Item arrived with a cracked casing');
      expect(disputed.disputes[0].description).toBe(
        'There is a visible crack that was not in the listing photos.',
      );
      expect(disputed.disputes[0].status).toBe('OPEN');
      expect(disputed.disputes[0].resolution).toBeNull();
      expect(disputed.disputes[0].openedBy.id).toBe(borrowerId);
      expect(disputed.events).toHaveLength(5);
      expect(disputed.events[4].eventType).toBe('DISPUTED');
      expect(disputed.events[4].fromStatus).toBe('ACTIVE');
      expect(disputed.events[4].actor?.id).toBe(borrowerId);

      const disputeRow = await ctx.prisma.dispute.findFirst({
        where: { bookingId: booking.id },
      });
      expect(disputeRow?.openedById).toBe(borrowerId);
      expect(disputeRow?.status).toBe('OPEN');

      // Every other lifecycle step is blocked while disputed.
      expect(
        (await borrower.post(`/api/v1/bookings/${booking.id}/request-return`, {})).status,
      ).toBe(409);
      expect((await owner.post(`/api/v1/bookings/${booking.id}/cancel`, {})).status).toBe(409);
      expect((await owner.post(`/api/v1/bookings/${booking.id}/confirm-return`, {})).status).toBe(
        409,
      );
    });

    it('opens a dispute from APPROVED and from RETURN_REQUESTED', async () => {
      const firstListing = await createPublishedListing(owner);
      const first = await requestBookingOk(borrower, firstListing.id);
      await approveBookingOk(first.id);
      const fromApproved = await owner.post(`/api/v1/bookings/${first.id}/disputes`, {
        reason: 'Borrower is not responding',
      });
      expect(fromApproved.status).toBe(201);
      expect(asBooking(fromApproved).status).toBe('DISPUTED');

      const secondListing = await createPublishedListing(owner);
      const second = await requestBookingOk(borrower, secondListing.id);
      await driveToReturnRequested(second.id);
      const fromReturn = await borrower.post(`/api/v1/bookings/${second.id}/disputes`, {
        reason: 'Owner will not accept the return',
      });
      expect(fromReturn.status).toBe(201);
      expect(asBooking(fromReturn).status).toBe('DISPUTED');
    });

    it('opens a dispute shortly after return, but not after the 7-day window', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      await driveToReturnRequested(booking.id);
      const confirmed = await owner.post(`/api/v1/bookings/${booking.id}/confirm-return`, {
        note: 'Returned, checking later.',
      });
      expect(confirmed.status).toBe(200);
      expect(asBooking(confirmed).status).toBe('COMPLETED');

      // Damage found on inspection after the return: disputable.
      const res = await owner.post(`/api/v1/bookings/${booking.id}/disputes`, {
        reason: 'Crack found after return',
        description: 'The casing crack was not visible at handover back.',
      });
      expect(res.status).toBe(201);
      expect(asBooking(res).status).toBe('DISPUTED');
      const event = await ctx.prisma.bookingEvent.findFirst({
        where: { bookingId: booking.id, eventType: 'DISPUTED' },
      });
      expect(event?.fromStatus).toBe('COMPLETED');

      // A booking completed more than 7 days ago is closed.
      const oldListing = await createPublishedListing(owner);
      const old = await requestBookingOk(borrower, oldListing.id);
      await driveToReturnRequested(old.id);
      await owner.post(`/api/v1/bookings/${old.id}/confirm-return`, {});
      await ctx.prisma.booking.update({
        where: { id: old.id },
        data: { completedAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000) },
      });
      const late = await owner.post(`/api/v1/bookings/${old.id}/disputes`, {
        reason: 'Too late',
      });
      expect(late.status).toBe(409);
      expect(late.body.code).toBe('BOOKING_STATUS_INVALID');
      expect(await ctx.prisma.dispute.count({ where: { bookingId: old.id } })).toBe(0);
    });

    it('rejects a second open dispute with 409', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      await driveToActive(booking.id);
      const first = await borrower.post(`/api/v1/bookings/${booking.id}/disputes`, {
        reason: 'Item is damaged',
      });
      expect(first.status).toBe(201);
      // The booking is DISPUTED now, so the second open fails on
      // state — the DISPUTE_ALREADY_OPEN code is the concurrent
      // safety net inside the transaction (see the race test).
      const second = await owner.post(`/api/v1/bookings/${booking.id}/disputes`, {
        reason: 'Borrower damaged it',
      });
      expect(second.status).toBe(409);
      expect(second.body.code).toBe('BOOKING_STATUS_INVALID');
      expect(await ctx.prisma.dispute.count({ where: { bookingId: booking.id } })).toBe(1);
      expect(
        await ctx.prisma.bookingEvent.count({
          where: { bookingId: booking.id, eventType: 'DISPUTED' },
        }),
      ).toBe(1);
    });

    it('lets exactly one of two simultaneous dispute opens succeed', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      await driveToActive(booking.id);
      const results = await Promise.allSettled([
        borrower.post(`/api/v1/bookings/${booking.id}/disputes`, {
          reason: 'Item is damaged',
        }),
        owner.post(`/api/v1/bookings/${booking.id}/disputes`, {
          reason: 'Borrower damaged it',
        }),
      ]);
      const statuses = results.map((result) =>
        result.status === 'fulfilled' ? result.value.status : 'rejected',
      );
      expect(statuses.sort()).toEqual([201, 409]);
      expect(await ctx.prisma.dispute.count({ where: { bookingId: booking.id } })).toBe(1);
      expect(
        await ctx.prisma.bookingEvent.count({
          where: { bookingId: booking.id, eventType: 'DISPUTED' },
        }),
      ).toBe(1);
      expect((await getBooking(owner, booking.id)).status).toBe('DISPUTED');
    });

    it('rejects disputes from PENDING and long-completed bookings, and strangers with 404', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      const pending = await borrower.post(`/api/v1/bookings/${booking.id}/disputes`, {
        reason: 'Too slow',
      });
      expect(pending.status).toBe(409);
      expect(pending.body.code).toBe('BOOKING_STATUS_INVALID');

      await driveToReturnRequested(booking.id);
      await owner.post(`/api/v1/bookings/${booking.id}/confirm-return`, {});
      // Completed long ago (outside the 7-day post-return
      // window): closed to disputes again.
      await ctx.prisma.booking.update({
        where: { id: booking.id },
        data: { completedAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000) },
      });
      const completed = await borrower.post(`/api/v1/bookings/${booking.id}/disputes`, {
        reason: 'After the fact',
      });
      expect(completed.status).toBe(409);

      const otherListing = await createPublishedListing(owner);
      const otherBooking = await requestBookingOk(borrower, otherListing.id);
      await driveToActive(otherBooking.id);
      expect(
        (
          await other.post(`/api/v1/bookings/${otherBooking.id}/disputes`, {
            reason: 'Not my booking',
          })
        ).status,
      ).toBe(404);
    });

    it('validates the dispute reason', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      await driveToActive(booking.id);

      const missing = await borrower.post(`/api/v1/bookings/${booking.id}/disputes`, {
        description: 'No reason given.',
      });
      expect(missing.status).toBe(400);
      expect(missing.body.code).toBe('VALIDATION_ERROR');

      const tooLong = await borrower.post(`/api/v1/bookings/${booking.id}/disputes`, {
        reason: 'x'.repeat(501),
      });
      expect(tooLong.status).toBe(400);
      expect(await ctx.prisma.dispute.count({ where: { bookingId: booking.id } })).toBe(0);
    });
  });

  describe('private evidence', () => {
    it('uploads and serves evidence to participants only', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      await driveToActive(booking.id);

      const uploaded = await borrower.attachEvidence(booking.id, PNG_1X1, 'crack.png');
      expect(uploaded.status).toBe(201);
      const evidence = uploaded.body as unknown as E2EEvidence;
      expect(evidence.id).toBeDefined();
      expect(evidence.mimeType).toBe('image/png');
      expect(evidence.sizeBytes).toBeGreaterThan(0);
      expect(evidence.url).toBe(`/api/v1/bookings/${booking.id}/evidence/${evidence.id}`);

      const detail = await getBooking(borrower, booking.id);
      expect(detail.evidence).toHaveLength(1);
      expect(detail.evidence[0].id).toBe(evidence.id);

      // Both participants can download it; a stranger and a
      // guest cannot.
      const asBorrower = await borrower.get(evidence.url);
      expect(asBorrower.status).toBe(200);
      expect(asBorrower.headers['content-type']).toContain('image/png');
      expect(asBorrower.headers['cache-control']).toBe('private, no-store');
      const asOwner = await owner.get(evidence.url);
      expect(asOwner.status).toBe(200);
      expect((await other.get(evidence.url)).status).toBe(404);
      const guest = new TestClient(ctx.server);
      expect((await guest.get(evidence.url)).status).toBe(401);

      // The attachment row really points at this booking.
      const row = await ctx.prisma.attachment.findUnique({ where: { id: evidence.id } });
      expect(row?.targetType).toBe('BOOKING');
      expect(row?.targetId).toBe(booking.id);
      expect(row?.uploaderId).toBe(borrowerId);
      expect(row?.storageKey.startsWith('evidence/')).toBe(true);
    });

    it('rejects evidence for the wrong booking or a made-up id', async () => {
      const firstListing = await createPublishedListing(owner);
      const first = await requestBookingOk(borrower, firstListing.id);
      await driveToActive(first.id);
      const uploaded = await borrower.attachEvidence(first.id, PNG_1X1, 'crack.png');
      expect(uploaded.status).toBe(201);
      const evidence = uploaded.body as unknown as E2EEvidence;

      const secondListing = await createPublishedListing(owner);
      const second = await requestBookingOk(borrower, secondListing.id);
      await driveToActive(second.id);
      // The file exists, but not under this booking.
      expect(
        (await borrower.get(`/api/v1/bookings/${second.id}/evidence/${evidence.id}`)).status,
      ).toBe(404);
      // A made-up attachment id is 404 too.
      expect(
        (await borrower.get(`/api/v1/bookings/${first.id}/evidence/${randomUUID()}`)).status,
      ).toBe(404);
    });

    it('rejects invalid, oversized and missing evidence files with no row left behind', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      await driveToActive(booking.id);

      const svg = await borrower.attachEvidence(
        booking.id,
        Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
        'drawing.svg',
      );
      expect(svg.status).toBe(400);
      expect(svg.body.code).toBe('INVALID_IMAGE');

      const text = await borrower.attachEvidence(
        booking.id,
        Buffer.from('hello world'),
        'note.txt',
      );
      expect(text.status).toBe(400);
      expect(text.body.code).toBe('INVALID_IMAGE');

      const empty = await borrower.attachEvidence(booking.id, Buffer.alloc(0), 'empty.png');
      expect(empty.status).toBe(400);

      const huge = Buffer.alloc(5 * 1024 * 1024 + 1, 0);
      const oversized = await borrower.attachEvidence(booking.id, huge, 'huge.png');
      expect(oversized.status).toBe(413);
      expect(oversized.body.code).toBe('FILE_TOO_LARGE');

      expect(
        await ctx.prisma.attachment.count({
          where: { targetType: 'BOOKING', targetId: booking.id },
        }),
      ).toBe(0);
    });

    it('rejects evidence on PENDING and COMPLETED bookings', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      const pending = await borrower.attachEvidence(booking.id, PNG_1X1, 'early.png');
      expect(pending.status).toBe(409);
      expect(pending.body.code).toBe('BOOKING_STATUS_INVALID');

      await driveToReturnRequested(booking.id);
      await owner.post(`/api/v1/bookings/${booking.id}/confirm-return`, {});
      const completed = await borrower.attachEvidence(booking.id, PNG_1X1, 'late.png');
      expect(completed.status).toBe(409);
    });

    it('caps evidence at 8 photos per booking', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      await driveToActive(booking.id);
      for (let i = 0; i < 8; i++) {
        const res = await borrower.attachEvidence(booking.id, PNG_1X1, `photo-${i}.png`);
        expect(res.status).toBe(201);
      }
      const ninth = await borrower.attachEvidence(booking.id, PNG_1X1, 'photo-8.png');
      expect(ninth.status).toBe(409);
      expect(ninth.body.code).toBe('EVIDENCE_LIMIT_REACHED');
      expect(
        await ctx.prisma.attachment.count({
          where: { targetType: 'BOOKING', targetId: booking.id },
        }),
      ).toBe(8);
    });

    it('does not serve evidence through the public listing-image route', async () => {
      const listing = await createPublishedListing(owner);
      const booking = await requestBookingOk(borrower, listing.id);
      await driveToActive(booking.id);
      const uploaded = await borrower.attachEvidence(booking.id, PNG_1X1, 'crack.png');
      expect(uploaded.status).toBe(201);
      const evidence = uploaded.body as unknown as E2EEvidence;
      // The public route looks up listing images by id; an
      // evidence id is not one, so it is 404 even for the owner.
      expect(
        (await owner.get(`/api/v1/listings/${listing.slug}/images/${evidence.id}`)).status,
      ).toBe(404);
    });
  });
});
