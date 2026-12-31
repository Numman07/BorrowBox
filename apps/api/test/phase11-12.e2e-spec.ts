import { randomUUID } from 'node:crypto';
import * as OTPAuth from 'otpauth';
import {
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
import { NotificationsService } from '../src/notifications/notifications.service';

/**
 * Phase 11–12 local completion e2e: email change, admin MFA,
 * platform settings, deletion completion, idempotency, support,
 * notification email preferences, agreement snapshot, audit
 * chain and suspended-owner visibility. Synthetic accounts on
 * the disposable test database only.
 */

const PREFIX = 'phase1112-e2e-';
const PASSWORD = 'TestPassword123456';

function body(res: TestResponse): Record<string, unknown> {
  return res.body;
}

function isoDaysFromNow(days: number): string {
  const date = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  date.setUTCHours(12, 0, 0, 0);
  return date.toISOString();
}

describe('Phase 11-12 local completion (e2e)', () => {
  let ctx: AuthTestApp;

  beforeAll(async () => {
    ctx = await createAuthTestApp();
  });

  afterAll(async () => {
    const users = await ctx.prisma.user.findMany({
      where: { email: { contains: 'phase1112-e2e-' } },
      select: { id: true },
    });
    const ids = users.map((user) => user.id);
    await ctx.prisma.supportTicket.deleteMany({ where: { memberId: { in: ids } } });
    await ctx.prisma.booking.deleteMany({
      where: { OR: [{ ownerId: { in: ids } }, { borrowerId: { in: ids } }] },
    });
    await ctx.prisma.listing.deleteMany({ where: { ownerId: { in: ids } } });
    await cleanupTestUsers(ctx.prisma, PREFIX);
    await ctx.prisma.platformSetting.deleteMany();
    await ctx.prisma.platformSettingHistory.deleteMany();
    await ctx.app.close();
  });

  async function makeUser(role: 'USER' | 'MODERATOR' | 'ADMIN' = 'USER', grantMfa = true) {
    ctx.rateLimits.clear();
    const email = testEmail(PREFIX);
    const client = await registerClient(ctx.server, email, PASSWORD, 'Phase User');
    const me = body(await client.get('/api/v1/users/me'));
    const id = me.id as string;
    if (role !== 'USER') {
      await ctx.prisma.user.update({ where: { id }, data: { role } });
    }
    await ctx.prisma.user.update({ where: { id }, data: { emailVerifiedAt: new Date() } });
    if (role !== 'USER' && grantMfa) await grantAdminMfa(ctx.prisma, id);
    return { email, client, id };
  }

  async function makeListing(owner: TestClient): Promise<{ id: string; slug: string }> {
    const categories = body(await owner.get('/api/v1/categories'));
    const categoryId = (categories.categories as Array<{ id: string }>)[0].id;
    const created = await owner.post('/api/v1/listings', {
      title: `Phase item ${randomUUID().slice(0, 8)}`,
      description: 'A synthetic item for Phase 11-12 tests.',
      categoryId,
      condition: 'GOOD',
      lendingMode: 'FREE',
      pickupArea: 'Test Area',
      rules: 'Return clean.',
    });
    expect(created.status).toBe(201);
    const listing = body(created);
    const published = await owner.post(`/api/v1/listings/${listing.id as string}/publish`, {});
    expect(published.status).toBe(200);
    return { id: listing.id as string, slug: listing.slug as string };
  }

  it('email change: old address works until confirmation, then sessions revoke and new address signs in', async () => {
    const { email, client } = await makeUser();
    const newEmail = testEmail(PREFIX);
    ctx.mail.clear();

    const wrong = await client.post('/api/v1/users/me/email-change', {
      newEmail,
      password: 'WrongPassword123',
    });
    expect(wrong.status).toBe(401);

    const requested = await client.post('/api/v1/users/me/email-change', {
      newEmail,
      password: PASSWORD,
    });
    expect(requested.status).toBe(200);
    expect(body(requested).pendingEmail).toBe(newEmail);

    // Old address still signs in before confirmation.
    await loginClient(ctx.server, email, PASSWORD);

    const confirmMail = ctx.mail.emails.find((entry) => entry.to === newEmail);
    expect(confirmMail).toBeDefined();
    const token = /token=([^\s]+)/.exec(confirmMail?.text ?? '')?.[1];
    expect(token).toBeDefined();

    const guest = new TestClient(ctx.server);
    await guest.get('/api/v1/health/live');
    const confirmed = await guest.post('/api/v1/auth/confirm-email-change', { token });
    expect(confirmed.status).toBe(200);

    // Replay gets the same generic response (no token oracle)
    // and changes nothing.
    const replay = await guest.post('/api/v1/auth/confirm-email-change', { token });
    expect(replay.status).toBe(200);

    // Prior session revoked; old address no longer signs in.
    expect((await client.get('/api/v1/users/me')).status).toBe(401);
    const oldLogin = new TestClient(ctx.server);
    await oldLogin.get('/api/v1/health/live');
    expect((await oldLogin.post('/api/v1/auth/login', { email, password: PASSWORD })).status).toBe(
      401,
    );
    await loginClient(ctx.server, newEmail, PASSWORD);
  });

  it('email change: duplicate target and cancellation', async () => {
    const first = await makeUser();
    const second = await makeUser();
    const taken = await first.client.post('/api/v1/users/me/email-change', {
      newEmail: second.email,
      password: PASSWORD,
    });
    expect(taken.status).toBe(409);

    const target = testEmail(PREFIX);
    expect(
      (
        await first.client.post('/api/v1/users/me/email-change', {
          newEmail: target,
          password: PASSWORD,
        })
      ).status,
    ).toBe(200);
    expect((await first.client.delete('/api/v1/users/me/email-change', {})).status).toBe(200);
    const status = body(await first.client.get('/api/v1/users/me/email-change'));
    expect(status.pendingEmail).toBeNull();
  });

  it('admin MFA: enroll, challenge gate, recovery code single use, promotion requires MFA', async () => {
    const admin = await makeUser('ADMIN', false);
    const status = body(await admin.client.get('/api/v1/users/me/mfa'));
    expect(status.configured).toBe(true);
    expect(status.confirmed).toBe(false);

    const enrolled = await admin.client.post('/api/v1/users/me/mfa/enroll', { password: PASSWORD });
    expect(enrolled.status).toBe(200);
    const secret = body(enrolled).secret as string;
    const totp = new OTPAuth.TOTP({
      issuer: 'BorrowBox',
      label: admin.email,
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(secret),
    });

    const wrong = await admin.client.post('/api/v1/users/me/mfa/confirm', { code: '000000' });
    expect(wrong.status).toBe(401);

    const confirmed = await admin.client.post('/api/v1/users/me/mfa/confirm', {
      code: totp.generate(),
    });
    expect(confirmed.status).toBe(200);
    const recoveryCodes = body(confirmed).recoveryCodes as string[];
    expect(recoveryCodes).toHaveLength(10);

    // Fresh session: admin area is gated until MFA verifies.
    const fresh = await loginClient(ctx.server, admin.email, PASSWORD);
    const gated = await fresh.get('/api/v1/admin/dashboard');
    expect(gated.status).toBe(403);
    expect(body(gated).code).toBe('MFA_REQUIRED');

    const verified = await fresh.post('/api/v1/users/me/mfa/verify', { code: recoveryCodes[0] });
    expect(verified.status).toBe(200);
    expect((await fresh.get('/api/v1/admin/dashboard')).status).toBe(200);

    // Recovery code cannot be reused.
    const another = await loginClient(ctx.server, admin.email, PASSWORD);
    expect(
      (await another.post('/api/v1/users/me/mfa/verify', { code: recoveryCodes[0] })).status,
    ).toBe(401);
    // TOTP works in the new session (next time step: the
    // confirm step cannot be replayed).
    expect(
      (
        await another.post('/api/v1/users/me/mfa/verify', {
          code: totp.generate({ timestamp: Date.now() + 31_000 }),
        })
      ).status,
    ).toBe(200);

    // Promotion to ADMIN requires the target to have MFA.
    const candidate = await makeUser('MODERATOR', false);
    const promote = await another.patch(`/api/v1/admin/users/${candidate.id}/role`, {
      role: 'ADMIN',
      reason: 'test promotion',
    });
    expect(promote.status).toBe(403);
    expect(body(promote).code).toBe('MFA_ENROLLMENT_REQUIRED');
  });

  it('platform settings: public allowlist, admin update with version check and history', async () => {
    const admin = await makeUser('ADMIN');
    const member = await makeUser();
    const guest = new TestClient(ctx.server);

    const publicBefore = body(await guest.get('/api/v1/settings/public'));
    expect(publicBefore.site_display_name).toBe('BorrowBox');
    expect(Object.keys(publicBefore).sort()).toEqual([
      'announcement',
      'prohibited_items_policy',
      'site_display_name',
      'support_email',
      'support_info',
    ]);

    expect((await member.client.get('/api/v1/admin/settings')).status).toBe(403);

    const listed = body(await admin.client.get('/api/v1/admin/settings'));
    const announcement = (listed.items as Array<Record<string, unknown>>).find(
      (item) => item.key === 'announcement',
    );
    expect(announcement).toBeDefined();

    const updated = await admin.client.patch('/api/v1/admin/settings/announcement', {
      value: 'Local test announcement',
      expectedVersion: announcement?.version,
      reason: 'e2e test',
    });
    expect(updated.status).toBe(200);
    expect(body(updated).version).toBe((announcement?.version as number) + 1);

    const stale = await admin.client.patch('/api/v1/admin/settings/announcement', {
      value: 'stale write',
      expectedVersion: announcement?.version,
      reason: 'e2e stale',
    });
    expect(stale.status).toBe(409);

    const publicAfter = body(await guest.get('/api/v1/settings/public'));
    expect(publicAfter.announcement).toBe('Local test announcement');

    const history = body(await admin.client.get('/api/v1/admin/settings/announcement/history'));
    expect((history.items as unknown[]).length).toBeGreaterThan(0);

    const invalid = await admin.client.patch('/api/v1/admin/settings/support_email', {
      value: 'not-an-email',
      expectedVersion: 0,
      reason: 'e2e invalid',
    });
    expect(invalid.status).toBe(400);
  });

  it('deletion: hold, dry-run blockers, completion anonymizes and is idempotent', async () => {
    const admin = await makeUser('ADMIN');
    const member = await makeUser();
    const other = await makeUser();
    const listing = await makeListing(member.client);

    const requested = await member.client.delete('/api/v1/users/me', { password: PASSWORD });
    expect(requested.status).toBe(200);

    const queue = body(await admin.client.get('/api/v1/admin/deletion-requests'));
    const entry = (queue.items as Array<Record<string, unknown>>).find(
      (item) => item.userId === member.id,
    );
    expect(entry).toBeDefined();
    const requestId = entry?.id as string;

    const held = await admin.client.post(`/api/v1/admin/deletion-requests/${requestId}/hold`, {
      reason: 'checking records',
    });
    expect(held.status).toBe(200);
    expect(body(held).status).toBe('ON_HOLD');
    expect(
      (await admin.client.post(`/api/v1/admin/deletion-requests/${requestId}/release`, {})).status,
    ).toBe(200);

    const preview = body(
      await admin.client.get(`/api/v1/admin/deletion-requests/${requestId}/preview`),
    );
    expect(preview.dryRun).toBe(true);
    expect(preview.blockers).toEqual([]);

    const dryRun = await admin.client.post(
      `/api/v1/admin/deletion-requests/${requestId}/complete`,
      {
        reason: 'dry run only',
      },
    );
    expect(dryRun.status).toBe(200);
    expect(body(dryRun).dryRun).toBe(true);
    // Nothing erased yet.
    const stillThere = await ctx.prisma.user.findUnique({ where: { id: member.id } });
    expect(stillThere?.email).toBe(member.email);

    const completed = await admin.client.post(
      `/api/v1/admin/deletion-requests/${requestId}/complete`,
      { reason: 'member requested erasure', execute: true },
    );
    expect(completed.status).toBe(200);
    expect(body(completed).status).toBe('COMPLETED');

    const erased = await ctx.prisma.user.findUnique({ where: { id: member.id } });
    expect(erased?.email).toContain('@deleted.borrowbox.local');
    expect(erased?.displayName).toBe('Deleted member');
    expect(erased?.deletedAt).not.toBeNull();

    const removedListing = await ctx.prisma.listing.findUnique({ where: { id: listing.id } });
    expect(removedListing?.status).toBe('REMOVED');

    // Unrelated member untouched.
    const untouched = await ctx.prisma.user.findUnique({ where: { id: other.id } });
    expect(untouched?.email).toBe(other.email);

    const again = await admin.client.post(`/api/v1/admin/deletion-requests/${requestId}/complete`, {
      reason: 'retry',
      execute: true,
    });
    expect(again.status).toBe(200);
    expect(body(again).alreadyCompleted).toBe(true);
  });

  it('idempotency: booking and message retries create one record; conflicting reuse is refused', async () => {
    const owner = await makeUser();
    const borrower = await makeUser();
    const listing = await makeListing(owner.client);
    const key = randomUUID();
    const payload = {
      startAt: isoDaysFromNow(3),
      endAt: isoDaysFromNow(5),
      acceptPickupRules: true,
    };
    const first = await borrower.client.post(`/api/v1/listings/${listing.id}/bookings`, payload, {
      headers: { 'Idempotency-Key': key },
    });
    expect(first.status).toBe(201);
    const retry = await borrower.client.post(`/api/v1/listings/${listing.id}/bookings`, payload, {
      headers: { 'Idempotency-Key': key },
    });
    expect(retry.status).toBe(201);
    expect(body(retry).id).toBe(body(first).id);

    const conflict = await borrower.client.post(
      `/api/v1/listings/${listing.id}/bookings`,
      { ...payload, endAt: isoDaysFromNow(6) },
      { headers: { 'Idempotency-Key': key } },
    );
    expect(conflict.status).toBe(409);
    expect(body(conflict).code).toBe('IDEMPOTENCY_KEY_CONFLICT');

    const bookingId = body(first).id as string;
    const messageKey = randomUUID();
    const message = await borrower.client.post(
      `/api/v1/bookings/${bookingId}/messages`,
      { body: 'Hello, is pickup flexible?' },
      { headers: { 'Idempotency-Key': messageKey } },
    );
    expect(message.status).toBe(201);
    const messageRetry = await borrower.client.post(
      `/api/v1/bookings/${bookingId}/messages`,
      { body: 'Hello, is pickup flexible?' },
      { headers: { 'Idempotency-Key': messageKey } },
    );
    expect(body(messageRetry).id).toBe(body(message).id);
    const conversation = await ctx.prisma.conversation.findUnique({ where: { bookingId } });
    const count = await ctx.prisma.message.count({
      where: { conversationId: conversation?.id, body: 'Hello, is pickup flexible?' },
    });
    expect(count).toBe(1);
  });

  it('agreement snapshot: approval refuses changed terms and locks agreed terms', async () => {
    const owner = await makeUser();
    const borrower = await makeUser();
    const listing = await makeListing(owner.client);
    const requested = await borrower.client.post(`/api/v1/listings/${listing.id}/bookings`, {
      startAt: isoDaysFromNow(4),
      endAt: isoDaysFromNow(6),
      acceptPickupRules: true,
    });
    expect(requested.status).toBe(201);
    const bookingId = body(requested).id as string;
    expect((body(requested).agreement as Record<string, unknown>).pickupArea).toBe('Test Area');

    await owner.client.patch(`/api/v1/listings/${listing.id}`, { pickupArea: 'Elsewhere' });
    const approveChanged = await owner.client.post(`/api/v1/bookings/${bookingId}/approve`, {});
    expect(approveChanged.status).toBe(409);
    expect(body(approveChanged).code).toBe('TERMS_CHANGED');

    await owner.client.patch(`/api/v1/listings/${listing.id}`, { pickupArea: 'Test Area' });
    const approved = await owner.client.post(`/api/v1/bookings/${bookingId}/approve`, {});
    expect(approved.status).toBe(200);
    expect(body(approved).agreementCapturedAt).not.toBeNull();
  });

  it('support: member ticket, staff reply, staff-only note stays private', async () => {
    const member = await makeUser();
    const stranger = await makeUser();
    const staff = await makeUser('MODERATOR');

    const created = await member.client.post('/api/v1/support/tickets', {
      subject: 'Cannot change my area',
      category: 'account',
      body: 'The profile form will not save my area.',
    });
    expect(created.status).toBe(201);
    const ticketId = body(created).id as string;

    expect((await stranger.client.get(`/api/v1/support/tickets/${ticketId}`)).status).toBe(404);

    const note = await staff.client.post(`/api/v1/admin/support/tickets/${ticketId}/replies`, {
      body: 'Internal: check profile validation logs.',
      staffOnly: true,
    });
    expect(note.status).toBe(200);

    const reply = await staff.client.post(`/api/v1/admin/support/tickets/${ticketId}/replies`, {
      body: 'Thanks — please try saving again now.',
      status: 'WAITING_MEMBER',
    });
    expect(reply.status).toBe(200);

    const mine = body(await member.client.get(`/api/v1/support/tickets/${ticketId}`));
    const bodies = (mine.messages as Array<Record<string, unknown>>).map((entry) => entry.body);
    expect(bodies).toContain('Thanks — please try saving again now.');
    expect(bodies.join(' ')).not.toContain('Internal:');
  });

  it('notification email preferences: opt-in delivers once, opt-out sends nothing', async () => {
    const member = await makeUser();
    const notifications = ctx.app.get(NotificationsService);
    ctx.mail.clear();

    const defaults = body(await member.client.get('/api/v1/users/me/notification-preferences'));
    expect(defaults.emailEnabled).toBe(false);

    await ctx.prisma.$transaction(async (tx) => {
      await notifications.createInTransaction(tx, {
        userId: member.id,
        type: 'BOOKING_APPROVED',
        title: 'Booking approved',
        body: 'Your booking was approved.',
        targetType: 'USER',
        targetId: member.id,
      });
    });
    await notifications.deliverPendingEmails();
    expect(ctx.mail.emails.filter((entry) => entry.to === member.email)).toHaveLength(0);

    await member.client.patch('/api/v1/users/me/notification-preferences', {
      emailEnabled: true,
      bookingEmails: true,
      messageEmails: true,
    });
    await ctx.prisma.$transaction(async (tx) => {
      await notifications.createInTransaction(tx, {
        userId: member.id,
        type: 'BOOKING_APPROVED',
        title: 'Booking approved again',
        body: 'Your second booking was approved.',
        targetType: 'USER',
        targetId: member.id,
      });
    });
    await notifications.deliverPendingEmails();
    await notifications.deliverPendingEmails();
    // No historical mail on later opt-in: only the new
    // notification is delivered, exactly once.
    const sent = ctx.mail.emails.filter((entry) => entry.to === member.email);
    expect(sent.map((entry) => entry.subject)).toEqual(['Booking approved again']);
  });

  it('audit chain verifies and detects tampering', async () => {
    const admin = await makeUser('ADMIN');
    // Disposable test database: start from a clean chain so
    // rows written by earlier local runs cannot mask the result.
    await ctx.prisma.auditLog.deleteMany();
    const settings = body(await admin.client.get('/api/v1/admin/settings'));
    const supportInfo = (settings.items as Array<Record<string, unknown>>).find(
      (item) => item.key === 'support_info',
    );
    const updated = await admin.client.patch('/api/v1/admin/settings/support_info', {
      value: 'Local support hours 9-5.',
      expectedVersion: supportInfo?.version,
      reason: 'audit chain test',
    });
    expect(updated.status).toBe(200);
    const verify = body(await admin.client.get('/api/v1/admin/audit-logs/verify'));
    expect(verify.valid).toBe(true);
    expect(verify.chained as number).toBeGreaterThan(0);

    const latest = await ctx.prisma.auditLog.findFirst({
      where: { entryHash: { not: null } },
      orderBy: { createdAt: 'desc' },
    });
    expect(latest).not.toBeNull();
    const original = latest?.metadataJson;
    await ctx.prisma.auditLog.update({
      where: { id: latest?.id },
      data: { metadataJson: { tampered: true } },
    });
    const broken = body(await admin.client.get('/api/v1/admin/audit-logs/verify'));
    expect(broken.valid).toBe(false);
    await ctx.prisma.auditLog.update({
      where: { id: latest?.id },
      data: { metadataJson: original ?? {} },
    });
    const restored = body(await admin.client.get('/api/v1/admin/audit-logs/verify'));
    expect(restored.valid).toBe(true);
  });

  it('suspended owner listings disappear from search and detail, then return', async () => {
    const owner = await makeUser();
    const viewer = await makeUser();
    const listing = await makeListing(owner.client);

    expect((await viewer.client.get(`/api/v1/listings/${listing.slug}`)).status).toBe(200);
    await ctx.prisma.user.update({ where: { id: owner.id }, data: { status: 'SUSPENDED' } });
    expect((await viewer.client.get(`/api/v1/listings/${listing.slug}`)).status).toBe(404);
    const search = body(await viewer.client.get('/api/v1/listings?limit=50'));
    const slugs = (search.items as Array<Record<string, unknown>>).map((item) => item.slug);
    expect(slugs).not.toContain(listing.slug);
    // A suspended owner cannot use their session either, so
    // the listing is hidden from them until restored.
    expect((await owner.client.get(`/api/v1/listings/${listing.slug}`)).status).toBe(404);

    await ctx.prisma.user.update({ where: { id: owner.id }, data: { status: 'ACTIVE' } });
    expect((await viewer.client.get(`/api/v1/listings/${listing.slug}`)).status).toBe(200);
  });

  it('calendar range and my-listings incoming counts', async () => {
    const owner = await makeUser();
    const borrower = await makeUser();
    const listing = await makeListing(owner.client);
    const requested = await borrower.client.post(`/api/v1/listings/${listing.id}/bookings`, {
      startAt: isoDaysFromNow(10),
      endAt: isoDaysFromNow(12),
      acceptPickupRules: true,
    });
    expect(requested.status).toBe(201);

    const mine = body(await owner.client.get('/api/v1/listings/mine'));
    const row = (mine.items as Array<Record<string, unknown>>).find(
      (item) => item.id === listing.id,
    );
    expect(row?.pendingRequestCount).toBe(1);

    const from = isoDaysFromNow(9);
    const to = isoDaysFromNow(13);
    const inRange = body(
      await borrower.client.get(
        `/api/v1/bookings?role=borrowed&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
      ),
    );
    expect((inRange.items as unknown[]).length).toBe(1);
    const outRange = body(
      await borrower.client.get(
        `/api/v1/bookings?role=borrowed&from=${encodeURIComponent(isoDaysFromNow(20))}&to=${encodeURIComponent(isoDaysFromNow(25))}`,
      ),
    );
    expect((outRange.items as unknown[]).length).toBe(0);
  });

  it('review: unenrolled admin is refused privileged routes but can enroll', async () => {
    const admin = await makeUser('ADMIN', false);
    const refused = await admin.client.get('/api/v1/admin/dashboard');
    expect(refused.status).toBe(403);
    expect(body(refused).code).toBe('MFA_ENROLLMENT_REQUIRED');
    expect((await admin.client.get('/api/v1/users/me')).status).toBe(200);
    expect((await admin.client.get('/api/v1/users/me/mfa')).status).toBe(200);
  });

  it('review: held deletion request cannot complete and erases nothing', async () => {
    const admin = await makeUser('ADMIN');
    const member = await makeUser();
    await member.client.delete('/api/v1/users/me', { password: PASSWORD });
    const queue = body(await admin.client.get('/api/v1/admin/deletion-requests'));
    const entry = (queue.items as Array<Record<string, unknown>>).find(
      (item) => item.userId === member.id,
    );
    const requestId = entry?.id as string;
    await admin.client.post(`/api/v1/admin/deletion-requests/${requestId}/hold`, {
      reason: 'legal hold',
    });
    const preview = body(
      await admin.client.get(`/api/v1/admin/deletion-requests/${requestId}/preview`),
    );
    expect((preview.blockers as string[]).join(' ')).toContain('on hold');
    const attempt = await admin.client.post(
      `/api/v1/admin/deletion-requests/${requestId}/complete`,
      { reason: 'try anyway', execute: true },
    );
    expect(attempt.status).toBe(409);
    const row = await ctx.prisma.user.findUnique({ where: { id: member.id } });
    expect(row?.email).toBe(member.email);
    expect(row?.deletedAt).toBeNull();
  });

  it('review: simultaneous setting edits produce one winner and one conflict', async () => {
    const admin = await makeUser('ADMIN');
    const listed = body(await admin.client.get('/api/v1/admin/settings'));
    const row = (listed.items as Array<Record<string, unknown>>).find(
      (item) => item.key === 'announcement',
    );
    const version = row?.version as number;
    const results = await Promise.all([
      admin.client.patch('/api/v1/admin/settings/announcement', {
        value: 'first writer',
        expectedVersion: version,
        reason: 'race test',
      }),
      admin.client.patch('/api/v1/admin/settings/announcement', {
        value: 'second writer',
        expectedVersion: version,
        reason: 'race test',
      }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  });
});
