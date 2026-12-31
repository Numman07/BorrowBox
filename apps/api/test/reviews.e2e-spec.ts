import { randomUUID } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import {
  REVIEWS_TEST_PREFIX,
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
 * Reviews e2e (blueprint §5.7, §11.4).
 *
 * Runs against the development database (seeded demo data). Write
 * tests use their own users (reviews-e2e- prefix), their own
 * listing per test, and clean up after themselves. Seed rows are
 * never modified. Reviews created here stay PENDING until a
 * moderator approves them in the admin spec; cleanup removes
 * them with the bookings.
 */

const RUN = randomUUID().slice(0, 8);
const PASSWORD = 'TestPassword123456';

interface E2EBookingBody {
  id: string;
  status: string;
  [key: string]: unknown;
}

interface E2EReview {
  id: string;
  bookingId: string;
  reviewerId: string;
  reviewerDisplayName: string;
  revieweeId: string;
  rating: number;
  comment: string | null;
  status: string;
  createdAt: string;
}

interface E2EPublicReviews {
  userId: string;
  reviews: E2EReview[];
  reviewCount: number;
  averageRating: number | null;
}

function asBooking(res: TestResponse): E2EBookingBody {
  return res.body as unknown as E2EBookingBody;
}

function asReview(res: TestResponse): E2EReview {
  return res.body as unknown as E2EReview;
}

function asPublicReviews(res: TestResponse): E2EPublicReviews {
  return res.body as unknown as E2EPublicReviews;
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

describe('reviews e2e', () => {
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
      where: { owner: { email: { startsWith: runScopedPrefix(REVIEWS_TEST_PREFIX) } } },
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
    if (deleteUsers) await cleanupTestUsers(ctx.prisma, REVIEWS_TEST_PREFIX);
  }

  async function createPublishedListing(client: TestClient): Promise<{ id: string }> {
    const createRes = await client.post('/api/v1/listings', {
      title: `Phase8 Test Item ${RUN}`,
      description: 'A test listing created by the Phase 8 reviews e2e spec.',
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

  async function driveToCompleted(): Promise<E2EBookingBody> {
    const listing = await createPublishedListing(owner);
    const requestRes = await borrower.post(
      `/api/v1/listings/${listing.id}/bookings`,
      validRequestBody(),
    );
    expect(requestRes.status).toBe(201);
    const booking = asBooking(requestRes);
    const approveRes = await owner.post(`/api/v1/bookings/${booking.id}/approve`, {});
    expect(approveRes.status).toBe(200);
    const readyRes = await owner.post(`/api/v1/bookings/${booking.id}/ready-for-pickup`, {
      conditionNotes: 'All good.',
    });
    expect(readyRes.status).toBe(200);
    const pickupRes = await borrower.post(`/api/v1/bookings/${booking.id}/confirm-pickup`, {
      note: 'Picked up.',
    });
    expect(pickupRes.status).toBe(200);
    const returnRes = await borrower.post(`/api/v1/bookings/${booking.id}/request-return`, {
      conditionNotes: 'Returned as borrowed.',
    });
    expect(returnRes.status).toBe(200);
    const confirmRes = await owner.post(`/api/v1/bookings/${booking.id}/confirm-return`, {});
    expect(confirmRes.status).toBe(200);
    const completed = asBooking(confirmRes);
    expect(completed.status).toBe('COMPLETED');
    return completed;
  }

  async function submitReviewOk(
    client: TestClient,
    bookingId: string,
    body: Record<string, unknown>,
  ): Promise<E2EReview> {
    const res = await client.post(`/api/v1/bookings/${bookingId}/reviews`, body);
    expect(res.status).toBe(201);
    return asReview(res);
  }

  beforeAll(async () => {
    ctx = await createAuthTestApp();
    owner = await registerClient(
      ctx.server,
      testEmail(REVIEWS_TEST_PREFIX),
      PASSWORD,
      'Reviews Owner',
    );
    borrower = await registerClient(
      ctx.server,
      testEmail(REVIEWS_TEST_PREFIX),
      PASSWORD,
      'Reviews Borrower',
    );
    other = await registerClient(
      ctx.server,
      testEmail(REVIEWS_TEST_PREFIX),
      PASSWORD,
      'Reviews Other',
    );
    const moderatorEmail = testEmail(REVIEWS_TEST_PREFIX);
    const moderatorRow = await ctx.prisma.user.create({
      data: {
        email: moderatorEmail,
        passwordHash: await bcrypt.hash(PASSWORD, 12),
        displayName: 'Reviews Moderator',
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

  test('participants can review a completed booking once each; the review starts PENDING', async () => {
    const booking = await driveToCompleted();
    const byBorrower = await submitReviewOk(borrower, booking.id, {
      rating: 5,
      comment: 'Great lender, item exactly as described.',
    });
    expect(byBorrower.status).toBe('PENDING');
    expect(byBorrower.revieweeId).toBe(ownerId);
    expect(byBorrower.reviewerDisplayName).toBe('Reviews Borrower');
    const byOwner = await submitReviewOk(owner, booking.id, { rating: 4 });
    expect(byOwner.revieweeId).toBe(borrowerId);
    expect(byOwner.comment).toBeNull();
  });

  test('a duplicate review is 409 and a non-completed booking cannot be reviewed', async () => {
    const booking = await driveToCompleted();
    await submitReviewOk(borrower, booking.id, { rating: 5 });
    const duplicate = await borrower.post(`/api/v1/bookings/${booking.id}/reviews`, { rating: 4 });
    expect(duplicate.status).toBe(409);
    expect((duplicate.body as { code: string }).code).toBe('REVIEW_ALREADY_EXISTS');

    const pending = await createPublishedListing(owner);
    const requestRes = await borrower.post(
      `/api/v1/listings/${pending.id}/bookings`,
      validRequestBody(),
    );
    expect(requestRes.status).toBe(201);
    const pendingBooking = asBooking(requestRes);
    const early = await borrower.post(`/api/v1/bookings/${pendingBooking.id}/reviews`, {
      rating: 5,
    });
    expect(early.status).toBe(409);
    expect((early.body as { code: string }).code).toBe('BOOKING_STATUS_INVALID');
  });

  test('a stranger gets 404 and a guest gets 401 when reviewing', async () => {
    const booking = await driveToCompleted();
    const stranger = await other.post(`/api/v1/bookings/${booking.id}/reviews`, { rating: 5 });
    expect(stranger.status).toBe(404);
    const guest = await new TestClient(ctx.server).post(`/api/v1/bookings/${booking.id}/reviews`, {
      rating: 5,
    });
    expect(guest.status).toBe(401);
  });

  test('rating validation rejects out-of-range and non-integer ratings', async () => {
    const booking = await driveToCompleted();
    for (const bad of [{ rating: 0 }, { rating: 6 }, { rating: 4.5 }, { rating: 'five' }, {}]) {
      const res = await borrower.post(`/api/v1/bookings/${booking.id}/reviews`, bad);
      expect(res.status).toBe(400);
    }
    const longComment = await borrower.post(`/api/v1/bookings/${booking.id}/reviews`, {
      rating: 5,
      comment: 'x'.repeat(2001),
    });
    expect(longComment.status).toBe(400);
    const count = await ctx.prisma.review.count({ where: { bookingId: booking.id } });
    expect(count).toBe(0);
  });

  test('only APPROVED reviews are public, and the average appears only at three reviews', async () => {
    const booking = await driveToCompleted();
    await submitReviewOk(borrower, booking.id, { rating: 5, comment: 'Excellent.' });
    // Still PENDING: not public, no aggregate.
    const before = await new TestClient(ctx.server).get(`/api/v1/users/${ownerId}/reviews`);
    expect(before.status).toBe(200);
    expect(asPublicReviews(before)).toEqual({
      userId: ownerId,
      reviews: [],
      reviewCount: 0,
      averageRating: null,
    });
    // Approve it as moderator; one approved review is still
    // below the aggregate threshold.
    const pending = await ctx.prisma.review.findFirst({ where: { bookingId: booking.id } });
    expect(pending).not.toBeNull();
    const approve = await moderator.patch(`/api/v1/admin/reviews/${pending!.id}`, {
      status: 'APPROVED',
    });
    expect(approve.status).toBe(200);
    const afterOne = await new TestClient(ctx.server).get(`/api/v1/users/${ownerId}/reviews`);
    expect(asPublicReviews(afterOne).reviewCount).toBe(1);
    expect(asPublicReviews(afterOne).averageRating).toBeNull();
    expect(asPublicReviews(afterOne).reviews[0].comment).toBe('Excellent.');
    expect(asPublicReviews(afterOne).reviews[0].status).toBe('APPROVED');

    // Two more completed bookings reviewed by two fresh
    // borrowers, approved the same way, bring the owner to
    // three approved reviews: average (5 + 4 + 3) / 3 = 4.
    for (const rating of [4, 3]) {
      const fresh = await registerClient(
        ctx.server,
        testEmail(REVIEWS_TEST_PREFIX),
        PASSWORD,
        `Reviews Borrower ${rating}`,
      );
      const listing = await createPublishedListing(owner);
      const requestRes = await fresh.post(
        `/api/v1/listings/${listing.id}/bookings`,
        validRequestBody(),
      );
      expect(requestRes.status).toBe(201);
      const freshBooking = asBooking(requestRes);
      await owner.post(`/api/v1/bookings/${freshBooking.id}/approve`, {});
      await owner.post(`/api/v1/bookings/${freshBooking.id}/ready-for-pickup`, {
        conditionNotes: 'OK.',
      });
      await fresh.post(`/api/v1/bookings/${freshBooking.id}/confirm-pickup`, { note: 'OK.' });
      await fresh.post(`/api/v1/bookings/${freshBooking.id}/request-return`, {
        conditionNotes: 'OK.',
      });
      const confirmRes = await owner.post(`/api/v1/bookings/${freshBooking.id}/confirm-return`, {});
      expect(asBooking(confirmRes).status).toBe('COMPLETED');
      await submitReviewOk(fresh, freshBooking.id, { rating });
      const freshPending = await ctx.prisma.review.findFirst({
        where: { bookingId: freshBooking.id },
      });
      const freshApprove = await moderator.patch(`/api/v1/admin/reviews/${freshPending!.id}`, {
        status: 'APPROVED',
      });
      expect(freshApprove.status).toBe(200);
    }
    const afterThree = await new TestClient(ctx.server).get(`/api/v1/users/${ownerId}/reviews`);
    expect(asPublicReviews(afterThree).reviewCount).toBe(3);
    expect(asPublicReviews(afterThree).averageRating).toBe(4);
    expect(asPublicReviews(afterThree).reviews.map((r) => r.rating)).toEqual([3, 4, 5]);
  });

  test('a rejected review stays hidden but is retained', async () => {
    const booking = await driveToCompleted();
    await submitReviewOk(borrower, booking.id, { rating: 1, comment: 'Terrible experience.' });
    const pending = await ctx.prisma.review.findFirst({ where: { bookingId: booking.id } });
    const reject = await moderator.patch(`/api/v1/admin/reviews/${pending!.id}`, {
      status: 'REJECTED',
      reason: 'Abusive language.',
    });
    expect(reject.status).toBe(200);
    const pub = await new TestClient(ctx.server).get(`/api/v1/users/${ownerId}/reviews`);
    expect(asPublicReviews(pub).reviewCount).toBe(0);
    const retained = await ctx.prisma.review.findUnique({ where: { id: pending!.id } });
    expect(retained?.status).toBe('REJECTED');
    expect(retained?.comment).toBe('Terrible experience.');
  });

  test('reviews for an unknown user are 404', async () => {
    const res = await new TestClient(ctx.server).get(`/api/v1/users/${randomUUID()}/reviews`);
    expect(res.status).toBe(404);
  });
});
