import { randomUUID } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import {
  MESSAGES_TEST_PREFIX,
  TestClient,
  cleanupTestUsers,
  createAuthTestApp,
  loginClient,
  registerClient,
  testEmail,
  type AuthTestApp,
  type TestResponse,
} from './auth-test-utils';

/**
 * Booking-scoped messages e2e (blueprint §5.6, §11.4).
 *
 * Runs against the development database (seeded demo data). Write
 * tests use their own users (messages-e2e- prefix), their own
 * listing per test, and clean up after themselves. Seed rows are
 * never modified. The moderator user is created directly in the
 * database (register only creates USER) and logged in through
 * the API, so its session is real.
 */

const RUN = randomUUID().slice(0, 8);
const PASSWORD = 'TestPassword123456';

interface E2EMessage {
  id: string;
  conversationId: string;
  senderId: string;
  senderDisplayName: string;
  body: string;
  readAt: string | null;
  createdAt: string;
}

interface E2EConversation {
  conversationId: string | null;
  messages: E2EMessage[];
}

interface E2EBookingBody {
  id: string;
  status: string;
  [key: string]: unknown;
}

function asBooking(res: TestResponse): E2EBookingBody {
  return res.body as unknown as E2EBookingBody;
}

function asConversation(res: TestResponse): E2EConversation {
  return res.body as unknown as E2EConversation;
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

describe('booking messages e2e', () => {
  let ctx: AuthTestApp;
  let owner: TestClient;
  let borrower: TestClient;
  let other: TestClient;
  let moderator: TestClient;
  let rateBorrower: TestClient;
  let ownerId: string;
  let borrowerId: string;
  let categoryId: string;

  async function cleanupBookings(deleteUsers = false): Promise<void> {
    const listings = await ctx.prisma.listing.findMany({
      where: { owner: { email: { startsWith: MESSAGES_TEST_PREFIX } } },
      select: { id: true },
    });
    const ids = listings.map((listing) => listing.id);
    const bookings = await ctx.prisma.booking.findMany({
      where: { listingId: { in: ids } },
      select: { id: true },
    });
    const bookingIds = bookings.map((booking) => booking.id);
    // Conversations and messages cascade from the booking; disputes
    // restrict booking deletion, so remove them first.
    await ctx.prisma.dispute.deleteMany({ where: { bookingId: { in: bookingIds } } });
    await ctx.prisma.booking.deleteMany({ where: { listingId: { in: ids } } });
    await ctx.prisma.listing.deleteMany({ where: { id: { in: ids } } });
    if (deleteUsers) await cleanupTestUsers(ctx.prisma, MESSAGES_TEST_PREFIX);
  }

  async function createPublishedListing(client: TestClient): Promise<{ id: string }> {
    const createRes = await client.post('/api/v1/listings', {
      title: `Phase7 Test Item ${RUN}`,
      description: 'A test listing created by the Phase 7 messages e2e spec.',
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

  async function createBooking(): Promise<E2EBookingBody> {
    const listing = await createPublishedListing(owner);
    const res = await borrower.post(`/api/v1/listings/${listing.id}/bookings`, validRequestBody());
    expect(res.status).toBe(201);
    return asBooking(res);
  }

  async function sendOk(client: TestClient, bookingId: string, body: string): Promise<E2EMessage> {
    const res = await client.post(`/api/v1/bookings/${bookingId}/messages`, { body });
    expect(res.status).toBe(201);
    return res.body as unknown as E2EMessage;
  }

  async function getMessagesOk(client: TestClient, bookingId: string): Promise<E2EConversation> {
    const res = await client.get(`/api/v1/bookings/${bookingId}/messages`);
    expect(res.status).toBe(200);
    return asConversation(res);
  }

  beforeAll(async () => {
    ctx = await createAuthTestApp();
    owner = await registerClient(
      ctx.server,
      testEmail(MESSAGES_TEST_PREFIX),
      PASSWORD,
      'Messages Owner',
    );
    borrower = await registerClient(
      ctx.server,
      testEmail(MESSAGES_TEST_PREFIX),
      PASSWORD,
      'Messages Borrower',
    );
    other = await registerClient(
      ctx.server,
      testEmail(MESSAGES_TEST_PREFIX),
      PASSWORD,
      'Messages Other',
    );
    rateBorrower = await registerClient(
      ctx.server,
      testEmail(MESSAGES_TEST_PREFIX),
      PASSWORD,
      'Messages Rate Borrower',
    );
    // A moderator cannot be registered through the API (register
    // only creates USER), so create the row directly and log in.
    const moderatorEmail = testEmail(MESSAGES_TEST_PREFIX);
    await ctx.prisma.user.create({
      data: {
        email: moderatorEmail,
        passwordHash: await bcrypt.hash(PASSWORD, 12),
        displayName: 'Messages Moderator',
        role: 'MODERATOR',
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
      },
    });
    moderator = await loginClient(ctx.server, moderatorEmail, PASSWORD);
    const ownerMe = await owner.get('/api/v1/users/me');
    ownerId = (ownerMe.body as unknown as { id: string }).id;
    const borrowerMe = await borrower.get('/api/v1/users/me');
    borrowerId = (borrowerMe.body as unknown as { id: string }).id;
    const categories = await ctx.prisma.category.findMany({ select: { id: true }, take: 1 });
    categoryId = categories[0].id;
    void ownerId;
    void borrowerId;
  });

  afterEach(async () => {
    await cleanupBookings(false);
  });

  afterAll(async () => {
    await cleanupBookings(true);
    await ctx.app.close();
  });

  test('a fresh booking has an empty thread, and participants can send and read', async () => {
    const booking = await createBooking();
    const empty = await getMessagesOk(owner, booking.id);
    expect(empty).toEqual({ conversationId: null, messages: [] });

    const first = await sendOk(borrower, booking.id, 'Hello! When can I pick it up?');
    expect(first.senderDisplayName).toBe('Messages Borrower');
    expect(first.readAt).toBeNull();
    const second = await sendOk(owner, booking.id, 'Tomorrow after 5pm works for me.');
    expect(second.senderDisplayName).toBe('Messages Owner');

    const thread = await getMessagesOk(borrower, booking.id);
    expect(thread.conversationId).toBe(first.conversationId);
    expect(thread.messages.map((m) => m.body)).toEqual([
      'Hello! When can I pick it up?',
      'Tomorrow after 5pm works for me.',
    ]);
    expect(thread.messages.map((m) => m.senderDisplayName)).toEqual([
      'Messages Borrower',
      'Messages Owner',
    ]);
  });

  test('a stranger gets 404 on read and send; a guest gets 401', async () => {
    const booking = await createBooking();
    const strangerRead = await other.get(`/api/v1/bookings/${booking.id}/messages`);
    expect(strangerRead.status).toBe(404);
    expect(strangerRead.body.code).toBe('NOT_FOUND');
    const strangerSend = await other.post(`/api/v1/bookings/${booking.id}/messages`, {
      body: 'I should not be here.',
    });
    expect(strangerSend.status).toBe(404);
    const guest = new TestClient(ctx.server);
    const guestRead = await guest.get(`/api/v1/bookings/${booking.id}/messages`);
    expect(guestRead.status).toBe(401);
    const guestSend = await guest.post(`/api/v1/bookings/${booking.id}/messages`, {
      body: 'Hello?',
    });
    expect(guestSend.status).toBe(401);
  });

  test('a moderator can read a conversation but cannot send', async () => {
    const booking = await createBooking();
    await sendOk(borrower, booking.id, 'Hi, is the charger included?');
    const read = await moderator.get(`/api/v1/bookings/${booking.id}/messages`);
    expect(read.status).toBe(200);
    expect(asConversation(read).messages).toHaveLength(1);
    const send = await moderator.post(`/api/v1/bookings/${booking.id}/messages`, {
      body: 'Moderator speaking.',
    });
    expect(send.status).toBe(404);
  });

  test('empty, whitespace-only and over-2000-char bodies are 400 with no row', async () => {
    const booking = await createBooking();
    for (const bad of ['', '   ', 'x'.repeat(2001)]) {
      const res = await borrower.post(`/api/v1/bookings/${booking.id}/messages`, { body: bad });
      expect(res.status).toBe(400);
    }
    const thread = await getMessagesOk(owner, booking.id);
    expect(thread.messages).toHaveLength(0);
    const ok = await sendOk(borrower, booking.id, 'x'.repeat(2000));
    expect(ok.body).toHaveLength(2000);
  });

  test('message bodies are stored verbatim (rendering as text is a frontend test)', async () => {
    const booking = await createBooking();
    const body = '<script>alert(1)</script> and <b>bold</b> & "quotes"';
    const sent = await sendOk(borrower, booking.id, body);
    expect(sent.body).toBe(body);
    const thread = await getMessagesOk(owner, booking.id);
    expect(thread.messages[0].body).toBe(body);
  });

  test('reading does not mark read; explicit mark-read does', async () => {
    const booking = await createBooking();
    await sendOk(borrower, booking.id, 'First message.');
    await sendOk(borrower, booking.id, 'Second message.');
    // The owner reads the thread: nothing is marked.
    const before = await getMessagesOk(owner, booking.id);
    expect(before.messages.every((m) => m.readAt === null)).toBe(true);
    const marked = await owner.post(`/api/v1/bookings/${booking.id}/messages/read`, {});
    expect(marked.status).toBe(200);
    expect((marked.body as unknown as { marked: number }).marked).toBe(2);
    const after = await getMessagesOk(owner, booking.id);
    expect(after.messages.every((m) => m.readAt !== null)).toBe(true);
    // Marking again marks nothing new.
    const again = await owner.post(`/api/v1/bookings/${booking.id}/messages/read`, {});
    expect((again.body as unknown as { marked: number }).marked).toBe(0);
    // The sender marking read marks nothing (their own messages
    // are never marked by their own mark-read).
    const senderMark = await borrower.post(`/api/v1/bookings/${booking.id}/messages/read`, {});
    expect((senderMark.body as unknown as { marked: number }).marked).toBe(0);
  });

  test('a suspended borrower gets 401 and cannot send; restored, they can send again', async () => {
    const booking = await createBooking();
    await ctx.prisma.user.update({ where: { id: borrowerId }, data: { status: 'SUSPENDED' } });
    try {
      const send = await borrower.post(`/api/v1/bookings/${booking.id}/messages`, {
        body: 'Can I still write?',
      });
      expect(send.status).toBe(401);
      const read = await borrower.get(`/api/v1/bookings/${booking.id}/messages`);
      expect(read.status).toBe(401);
    } finally {
      await ctx.prisma.user.update({ where: { id: borrowerId }, data: { status: 'ACTIVE' } });
    }
    const after = await sendOk(borrower, booking.id, 'I am back.');
    expect(after.body).toBe('I am back.');
  });

  test('rate limit: 20 sends pass, the 21st is 429 RATE_LIMITED', async () => {
    const listing = await createPublishedListing(owner);
    const res = await rateBorrower.post(
      `/api/v1/listings/${listing.id}/bookings`,
      validRequestBody(),
    );
    expect(res.status).toBe(201);
    const booking = asBooking(res);
    for (let i = 0; i < 20; i += 1) {
      const sent = await rateBorrower.post(`/api/v1/bookings/${booking.id}/messages`, {
        body: `message ${i + 1}`,
      });
      expect(sent.status).toBe(201);
    }
    const limited = await rateBorrower.post(`/api/v1/bookings/${booking.id}/messages`, {
      body: 'message 21',
    });
    expect(limited.status).toBe(429);
    expect(limited.body.code).toBe('RATE_LIMITED');
    // Another user is unaffected by the first user's limit.
    const unaffected = await sendOk(owner, booking.id, 'I can still write.');
    expect(unaffected.body).toBe('I can still write.');
  });
});
