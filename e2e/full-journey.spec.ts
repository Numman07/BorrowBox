import { randomBytes, createHash } from 'node:crypto';
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { projectContext } from './context';
import { createPrismaClient } from '../apps/api/src/database/prisma-client';
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';

dotenv.config({ path: '.env' });

/**
 * Phase 10 browser journeys (final QA & release candidate).
 *
 * The complete borrowing lifecycle in one browser flow —
 * owner creates and publishes a listing, borrower searches
 * and requests it, owner approves, owner marks ready, borrower
 * confirms pickup, borrower requests return, owner confirms
 * return, borrower reviews — plus the negative permission cases
 * (guest, stranger, LIMITED user, wrong-actor approve) and a
 * separate dispute + moderation journey (borrower disputes,
 * admin resolves, audit log records it).
 *
 * Registration itself is proven by e2e/auth.spec.ts (register
 * → verify via the local outbox → profile → logout → login);
 * the register/login endpoints share a 5-per-IP rate-limit
 * budget, so this spec seeds its users directly in the database
 * with server-side sessions, as in the earlier journeys. The
 * browser still sends the real HttpOnly session cookie and CSRF
 * cookie, and every mutation still passes the CSRF guard.
 */

const PASSWORD = 'TestPassword123456';
const RUN = randomBytes(4).toString('hex');

const prisma = createPrismaClient(process.env.DATABASE_URL ?? '');

interface SeededUser {
  id: string;
  email: string;
  sessionToken: string;
  csrfToken: string;
}

let owner: SeededUser;
let borrower: SeededUser;
let stranger: SeededUser;
let limited: SeededUser;
let admin: SeededUser;

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

async function seedUser(
  displayName: string,
  email: string,
  role: 'USER' | 'MODERATOR' | 'ADMIN' = 'USER',
  status: 'ACTIVE' | 'LIMITED' = 'ACTIVE',
): Promise<SeededUser> {
  const passwordHash = await bcrypt.hash(PASSWORD, 12);
  const user = await prisma.user.create({
    data: {
      email,
      passwordHash,
      displayName,
      role,
      status,
      emailVerifiedAt: new Date(),
      profile: { create: { approximateArea: 'Dhanmondi, Dhaka' } },
      // Borrowing requires approved ID verification.
      identityVerification: {
        create: {
          status: 'APPROVED',
          frontImageKey: 'identity/00000000-0000-4000-8000-000000000001.jpg',
          reviewedAt: new Date(),
        },
      },
    },
  });
  const sessionToken = randomBytes(32).toString('hex');
  const csrfToken = randomBytes(32).toString('hex');
  await prisma.session.create({
    data: {
      userId: user.id,
      tokenHash: sha256Hex(sessionToken),
      csrfTokenHash: sha256Hex(csrfToken),
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      mfaVerifiedAt: role === 'ADMIN' ? new Date() : null,
    },
  });
  if (role === 'ADMIN') {
    await prisma.mfaCredential.create({
      data: { userId: user.id, secretCiphertext: 'e2e-test-only', confirmedAt: new Date() },
    });
  }
  return { id: user.id, email, sessionToken, csrfToken };
}

async function loggedInContext(browser: Browser, user: SeededUser): Promise<BrowserContext> {
  const context = await projectContext(browser);
  await context.addCookies([
    {
      name: 'borrowbox_session',
      value: user.sessionToken,
      domain: 'localhost',
      path: '/',
      httpOnly: true,
    },
    {
      name: 'borrowbox_csrf',
      value: user.csrfToken,
      domain: 'localhost',
      path: '/',
    },
  ]);
  return context;
}

async function cleanupTestData(): Promise<void> {
  const emails = [owner?.email, borrower?.email, stranger?.email, limited?.email, admin?.email]
    .filter(Boolean)
    .filter((email): email is string => email !== undefined);
  const ids = [owner?.id, borrower?.id, stranger?.id, limited?.id, admin?.id]
    .filter(Boolean)
    .filter((id): id is string => id !== undefined);
  if (emails.length === 0) return;
  const listings = await prisma.listing.findMany({
    where: { owner: { email: { in: emails } } },
    select: { id: true },
  });
  const listingIds = listings.map((listing) => listing.id);
  const bookings = await prisma.booking.findMany({
    where: { listingId: { in: listingIds } },
    select: { id: true },
  });
  const bookingIds = bookings.map((booking) => booking.id);
  await prisma.savedItem.deleteMany({ where: { listingId: { in: listingIds } } });
  await prisma.report.deleteMany({ where: { reporterId: { in: ids } } });
  await prisma.review.deleteMany({ where: { bookingId: { in: bookingIds } } });
  await prisma.dispute.deleteMany({ where: { bookingId: { in: bookingIds } } });
  await prisma.booking.deleteMany({ where: { listingId: { in: listingIds } } });
  await prisma.listing.deleteMany({ where: { id: { in: listingIds } } });
  await prisma.user.deleteMany({ where: { email: { in: emails } } });
}

function dateInput(days: number): string {
  const date = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return date.toISOString().slice(0, 10);
}

async function createPublishedListing(context: BrowserContext, title: string): Promise<void> {
  const page = await context.newPage();
  await page.goto('/listings/new');
  await expect(page.getByRole('heading', { name: 'Create a listing' })).toBeVisible();
  await page.getByLabel('Title').fill(title);
  await page.getByLabel('Description').fill('A cordless drill for the Phase 10 full journey.');
  await page.getByLabel('Category').selectOption({ label: 'Tools' });
  await page.getByLabel(/Pickup area/).fill('Dhanmondi, Dhaka');
  await page.getByRole('button', { name: 'Publish item' }).click();
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  await page.close();
}

async function requestBooking(context: BrowserContext, title: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto('/browse');
  // The search filters live as the user types — there is no
  // Search button.
  await page.getByRole('searchbox', { name: 'Search' }).fill(title);
  await expect(page.getByText(title)).toBeVisible();
  await page.getByRole('link', { name: title }).first().click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await page.getByLabel('Start date').fill(dateInput(3));
  await page.getByLabel('End date').fill(dateInput(6));
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Send booking request' }).click();
  await expect(page.getByText('Pending').first()).toBeVisible();
  return page;
}

async function openBookingFromList(context: BrowserContext, title: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto('/bookings');
  await page.getByRole('tab', { name: 'Incoming requests' }).click();
  await expect(page.getByRole('link', { name: title })).toBeVisible();
  await page.getByRole('link', { name: title }).click();
  await expect(page.getByRole('button', { name: 'Approve request' })).toBeVisible();
  return page;
}

test.beforeAll(async () => {
  owner = await seedUser('Full Journey Owner', `full-journey-owner-${RUN}@borrowbox.local`);
  borrower = await seedUser(
    'Full Journey Borrower',
    `full-journey-borrower-${RUN}@borrowbox.local`,
  );
  stranger = await seedUser(
    'Full Journey Stranger',
    `full-journey-stranger-${RUN}@borrowbox.local`,
  );
  limited = await seedUser(
    'Full Journey Limited',
    `full-journey-limited-${RUN}@borrowbox.local`,
    'USER',
    'LIMITED',
  );
  admin = await seedUser(
    'Full Journey Admin',
    `full-journey-admin-${RUN}@borrowbox.local`,
    'ADMIN',
  );
});

test.afterAll(async () => {
  await cleanupTestData();
  await prisma.$disconnect();
});

test('complete journey: list, search, request, approve, pickup, return, review', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const title = `Full Journey Drill ${RUN}`;
  const ownerContext = await loggedInContext(browser, owner);
  const borrowerContext = await loggedInContext(browser, borrower);
  // Correction (review D5): manually created contexts must use
  // the project's viewport — verify it here, on both contexts,
  // instead of assuming it.
  for (const context of [ownerContext, borrowerContext]) {
    const probe = await context.newPage();
    expect(probe.viewportSize()).toEqual(test.info().project.use.viewport);
    await probe.close();
  }

  // Owner lists and publishes.
  await createPublishedListing(ownerContext, title);

  // Borrower finds it by search and requests it.
  const borrowerPage = await requestBooking(borrowerContext, title);

  // Owner approves.
  const ownerPage = await openBookingFromList(ownerContext, title);
  await ownerPage.getByRole('button', { name: 'Approve request' }).click();
  await expect(ownerPage.getByText('Approved').first()).toBeVisible();

  // Owner marks ready; borrower confirms pickup.
  await ownerPage.getByLabel(/Condition notes/).fill('Battery charged, case included.');
  await ownerPage.getByRole('button', { name: 'Mark ready for pickup' }).click();
  await expect(ownerPage.getByText('Ready for pickup').first()).toBeVisible();
  await borrowerPage.reload();
  await expect(borrowerPage.getByText('Ready for pickup').first()).toBeVisible();
  await borrowerPage.getByRole('button', { name: 'Confirm pickup' }).click();
  await expect(borrowerPage.getByText('Active').first()).toBeVisible();

  // Borrower requests return; owner confirms.
  await borrowerPage.getByLabel(/Condition notes/).fill('Returned in the same condition.');
  await borrowerPage.getByRole('button', { name: 'Request return' }).click();
  await expect(borrowerPage.getByText('Return requested').first()).toBeVisible();
  await ownerPage.reload();
  await ownerPage.getByRole('button', { name: 'Confirm return' }).click();
  await expect(ownerPage.getByText('Completed').first()).toBeVisible();

  // Borrower reviews the owner.
  await borrowerPage.reload();
  await expect(borrowerPage.getByRole('heading', { name: 'Leave a review' })).toBeVisible();
  await borrowerPage.getByLabel('Rating out of 5').selectOption('5');
  await borrowerPage.getByLabel(/Comment/).fill('Smooth borrow, item as described.');
  await borrowerPage.getByRole('button', { name: 'Submit review' }).click();
  await expect(borrowerPage.getByText(/Thank you — your review was submitted/)).toBeVisible();

  // The review is PENDING (moderated), so the owner's public
  // profile shows no public review yet — but the DB row exists.
  const review = await prisma.review.findFirst({
    where: { booking: { listing: { title } } },
  });
  expect(review).not.toBeNull();
  expect(review?.status).toBe('PENDING');

  await ownerContext.close();
  await borrowerContext.close();
});

test('negative permissions: guest, stranger, LIMITED user and wrong-actor approve', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const title = `Full Journey Negative ${RUN}`;
  const ownerContext = await loggedInContext(browser, owner);
  const borrowerContext = await loggedInContext(browser, borrower);
  const strangerContext = await loggedInContext(browser, stranger);
  const limitedContext = await loggedInContext(browser, limited);

  await createPublishedListing(ownerContext, title);

  // Guest: the detail page asks them to log in instead of
  // showing the request form.
  const guestContext = await projectContext(browser);
  const guestPage = await guestContext.newPage();
  await guestPage.goto('/browse');
  await guestPage.getByRole('searchbox', { name: 'Search' }).fill(title);
  await expect(guestPage.getByText(title)).toBeVisible();
  await guestPage.getByRole('link', { name: title }).first().click();
  await expect(guestPage.getByText(/Log in to request this item/i)).toBeVisible();
  await guestContext.close();

  // Borrower requests; the booking now exists.
  const borrowerPage = await requestBooking(borrowerContext, title);
  const bookingUrl = borrowerPage.url();

  // Stranger cannot open the booking detail page.
  const strangerPage = await strangerContext.newPage();
  await strangerPage.goto(bookingUrl);
  await expect(strangerPage.getByText(/not found|could not load/i)).toBeVisible();

  // Wrong actor (the borrower) sees no Approve button.
  await expect(borrowerPage.getByRole('button', { name: 'Approve request' })).toHaveCount(0);

  // LIMITED user cannot request a booking: the API refuses
  // with 409 and the form shows the error.
  const limitedPage = await limitedContext.newPage();
  await limitedPage.goto('/browse');
  await limitedPage.getByRole('searchbox', { name: 'Search' }).fill(title);
  await expect(limitedPage.getByText(title)).toBeVisible();
  await limitedPage.getByRole('link', { name: title }).first().click();
  await expect(limitedPage.getByRole('heading', { name: title })).toBeVisible();
  await limitedPage.getByLabel('Start date').fill(dateInput(3));
  await limitedPage.getByLabel('End date').fill(dateInput(6));
  await limitedPage.getByRole('checkbox').check();
  await limitedPage.getByRole('button', { name: 'Send booking request' }).click();
  await expect(limitedPage.getByRole('alert')).toBeVisible();

  await ownerContext.close();
  await borrowerContext.close();
  await strangerContext.close();
  await limitedContext.close();
});

test('dispute + moderation: borrower disputes, admin resolves, audit log records it', async ({
  browser,
}) => {
  test.skip(test.info().project.name !== 'chromium', 'dispute journey runs on desktop only');
  test.setTimeout(120_000);
  const title = `Full Journey Dispute ${RUN}`;
  const ownerContext = await loggedInContext(browser, owner);
  const borrowerContext = await loggedInContext(browser, borrower);
  const adminContext = await loggedInContext(browser, admin);

  await createPublishedListing(ownerContext, title);
  const borrowerPage = await requestBooking(borrowerContext, title);
  const ownerPage = await openBookingFromList(ownerContext, title);
  await ownerPage.getByRole('button', { name: 'Approve request' }).click();
  await expect(ownerPage.getByText('Approved').first()).toBeVisible();
  await ownerPage.getByRole('button', { name: 'Mark ready for pickup' }).click();
  await expect(ownerPage.getByText('Ready for pickup').first()).toBeVisible();
  await borrowerPage.reload();
  await borrowerPage.getByRole('button', { name: 'Confirm pickup' }).click();
  await expect(borrowerPage.getByText('Active').first()).toBeVisible();

  // Borrower opens a dispute.
  await borrowerPage.getByRole('button', { name: 'Open a dispute' }).click();
  await borrowerPage.getByLabel(/Reason for the dispute/).fill('Item arrived with a cracked case.');
  await borrowerPage.getByLabel(/Details/).fill('The drill case is cracked; the drill works.');
  await borrowerPage.getByRole('button', { name: 'Open dispute' }).click();
  await expect(borrowerPage.getByText('Disputed').first()).toBeVisible();

  // Admin resolves as NO_VIOLATION with the booking outcome
  // COMPLETED (correction A3: every resolution is terminal —
  // the booking never returns to a live state). Scope to this
  // dispute's row: the seeded dispute has identical controls.
  const adminPage = await adminContext.newPage();
  await adminPage.goto('/admin');
  await expect(adminPage.getByRole('heading', { name: 'Admin', exact: true })).toBeVisible();
  await adminPage.getByRole('button', { name: 'Disputes', exact: true }).click();
  await expect(adminPage.getByText(title).first()).toBeVisible();
  const disputeRow = adminPage.locator('li', { hasText: title }).first();
  await disputeRow.getByLabel(/Resolution for dispute/).selectOption({ label: 'No violation' });
  await disputeRow
    .getByLabel(/Booking outcome for dispute/)
    .selectOption({ label: 'Complete the booking' });
  await disputeRow
    .getByLabel(/Resolution note for dispute/)
    .fill('The crack was pre-existing wear, visible in the listing photos.');
  await disputeRow.getByRole('button', { name: 'Resolve' }).click();
  await expect(adminPage.getByText('Resolved: NO_VIOLATION')).toBeVisible();

  // The booking is COMPLETED, and the audit log recorded the
  // resolution against the dispute itself.
  await borrowerPage.reload();
  await expect(borrowerPage.getByText('Completed').first()).toBeVisible();
  const dispute = await prisma.dispute.findFirst({
    where: { booking: { listing: { title } } },
    select: { id: true, status: true },
  });
  expect(dispute).not.toBeNull();
  expect(dispute?.status).toBe('RESOLVED');
  const audit = await prisma.auditLog.findFirst({
    where: { targetType: 'DISPUTE', targetId: dispute?.id ?? '' },
  });
  expect(audit).not.toBeNull();
  expect(audit?.actorId).toBe(admin.id);

  await ownerContext.close();
  await borrowerContext.close();
  await adminContext.close();
});
