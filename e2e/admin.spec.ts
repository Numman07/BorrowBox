import { randomBytes, createHash, randomUUID } from 'node:crypto';
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { projectContext } from './context';
import { createPrismaClient } from '../apps/api/src/database/prisma-client';
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';

dotenv.config({ path: '.env' });

/**
 * Phase 8 browser journeys (trust, reporting, admin).
 *
 * An admin opens the dashboard (live numbers), works the
 * disputes queue, resolves a dispute through the UI, and the
 * booking state changes as documented; an ordinary user cannot
 * open the admin area. The booking is driven to DISPUTED
 * through the real UI (Phase 6 journey), then resolved through
 * the admin UI.
 *
 * Users are seeded directly in the database with server-side
 * sessions (the same rows the login endpoint writes), as in the
 * Phase 5/6/7 journeys: the register/login endpoints share a
 * 5-per-IP rate-limit budget the auth journey already uses. No
 * protection is weakened — the browser still sends the real
 * HttpOnly session cookie and CSRF cookie, and every mutation
 * still passes the CSRF guard.
 */

const PASSWORD = 'TestPassword123456';

const prisma = createPrismaClient(process.env.DATABASE_URL ?? '');

interface SeededUser {
  id: string;
  email: string;
  sessionToken: string;
  csrfToken: string;
}

let owner: SeededUser;
let borrower: SeededUser;
let admin: SeededUser;

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

async function seedUser(
  displayName: string,
  email: string,
  role: 'USER' | 'ADMIN' = 'USER',
): Promise<SeededUser> {
  const passwordHash = await bcrypt.hash(PASSWORD, 12);
  const user = await prisma.user.create({
    data: {
      email,
      passwordHash,
      displayName,
      role,
      status: 'ACTIVE',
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
  const emails = [owner?.email, borrower?.email, admin?.email].filter(Boolean);
  if (emails.length === 0) return;
  // Queue-pagination fixture reports (reporter is the borrower).
  if (borrower) {
    await prisma.report.deleteMany({ where: { reporterId: borrower.id } });
  }
  const listings = await prisma.listing.findMany({
    where: { owner: { email: { in: emails } } },
    select: { id: true },
  });
  const ids = listings.map((listing) => listing.id);
  const bookings = await prisma.booking.findMany({
    where: { listingId: { in: ids } },
    select: { id: true },
  });
  const bookingIds = bookings.map((booking) => booking.id);
  await prisma.review.deleteMany({ where: { bookingId: { in: bookingIds } } });
  await prisma.dispute.deleteMany({ where: { bookingId: { in: bookingIds } } });
  await prisma.booking.deleteMany({ where: { listingId: { in: ids } } });
  await prisma.listing.deleteMany({ where: { id: { in: ids } } });
  await prisma.user.deleteMany({ where: { email: { in: emails } } });
}

/** A date `days` from today, as YYYY-MM-DD for a date input. */
function dateInput(days: number): string {
  const date = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return date.toISOString().slice(0, 10);
}

function assertNoOverflow(page: Page): Promise<void> {
  return expect(
    page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    ),
  ).resolves.toBe(true);
}

async function createPublishedListing(context: BrowserContext, title: string): Promise<void> {
  const page = await context.newPage();
  await page.goto('/listings/new');
  await expect(page.getByRole('heading', { name: 'Create a listing' })).toBeVisible();
  await page.getByLabel('Title').fill(title);
  await page.getByLabel('Description').fill('A cordless drill for the Playwright admin test.');
  await page.getByLabel('Category').selectOption({ label: 'Tools' });
  await page.getByLabel(/Pickup area/).fill('Dhanmondi, Dhaka');
  await page.getByRole('button', { name: 'Publish item' }).click();
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  await page.close();
}

async function requestBooking(context: BrowserContext, title: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto('/browse');
  await page.getByRole('searchbox', { name: 'Search' }).fill(title);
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
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  return page;
}

test.beforeAll(async () => {
  const stamp = Date.now();
  owner = await seedUser(
    'Playwright Admin Lender',
    `playwright-admin-owner-${stamp}@borrowbox.local`,
  );
  borrower = await seedUser(
    'Playwright Admin Borrower',
    `playwright-admin-borrower-${stamp}@borrowbox.local`,
  );
  admin = await seedUser('Playwright Admin', `playwright-admin-${stamp}@borrowbox.local`, 'ADMIN');
});

test.afterAll(async () => {
  await cleanupTestData();
  await prisma.$disconnect();
});

test('admin resolves a dispute through the UI and the booking completes', async ({ browser }) => {
  test.skip(test.info().project.name !== 'chromium', 'admin journey runs on desktop only');
  const stamp = Date.now();
  const title = `Playwright Admin Drill ${stamp}`;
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
  await borrowerPage.getByRole('button', { name: 'Open a dispute' }).click();
  await borrowerPage
    .getByLabel(/Reason for the dispute/)
    .fill('Item arrived with a cracked casing');
  await borrowerPage.getByLabel(/Details \(optional\)/).fill('There is a visible crack.');
  await borrowerPage.getByRole('button', { name: 'Open dispute' }).click();
  await expect(borrowerPage.getByText('Disputed').first()).toBeVisible();

  // The admin dashboard loads with live numbers and the
  // dispute is in the queue.
  const adminPage = await adminContext.newPage();
  await adminPage.goto('/admin');
  await expect(adminPage.getByRole('heading', { name: 'Admin' })).toBeVisible();
  await expect(adminPage.getByText('Open disputes')).toBeVisible();
  await adminPage.getByRole('button', { name: 'Disputes', exact: true }).click();
  // The seeded dispute uses the same reason text, so match the
  // listing title instead: it appears in this dispute's row.
  await expect(adminPage.getByText(title).first()).toBeVisible();

  // Resolve as NO_VIOLATION with the booking outcome
  // COMPLETED (correction A3: every resolution is terminal).
  // Scope to this dispute's row: the seeded dispute has
  // identical controls.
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

  await borrowerPage.reload();
  await expect(borrowerPage.getByText('Completed').first()).toBeVisible();
  await expect(borrowerPage.getByText('Dispute resolved')).toBeVisible();
  await ownerPage.reload();
  await expect(ownerPage.getByText('Completed').first()).toBeVisible();

  await assertNoOverflow(adminPage);
  await ownerContext.close();
  await borrowerContext.close();
  await adminContext.close();
});

test('an ordinary user cannot open the admin area', async ({ browser }) => {
  test.skip(test.info().project.name !== 'chromium', 'admin journey runs on desktop only');
  const borrowerContext = await loggedInContext(browser, borrower);
  const page = await borrowerContext.newPage();
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Admin area' })).toBeVisible();
  await expect(page.getByText('This area is for moderators and admins.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Dashboard' })).toHaveCount(0);
  await borrowerContext.close();
});

test('the admin page works on a phone without horizontal overflow', async ({ browser }) => {
  test.skip(test.info().project.name !== 'mobile', 'admin mobile check runs on mobile only');
  const adminContext = await loggedInContext(browser, admin);
  const page = await adminContext.newPage();
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Admin' })).toBeVisible();
  await assertNoOverflow(page);
  await adminContext.close();
});

/**
 * Follow-up F3: narrow-screen queue pagination by keyboard,
 * including failure recovery. With more reports than one page
 * holds, the pager is reachable by Tab alone at phone width,
 * Enter moves to page 2, a failed page load shows an error
 * with a working Try again, and recovery returns to a loaded
 * queue — the admin is never stranded on a dead screen.
 */
test('admin report queue paginates by keyboard on a phone and recovers from a failed load', async ({
  browser,
}) => {
  test.skip(test.info().project.name !== 'mobile', 'narrow-screen pagination runs on mobile only');
  const stamp = Date.now();
  await prisma.report.createMany({
    data: Array.from({ length: 25 }, (_, i) => ({
      reporterId: borrower.id,
      targetType: 'USER' as const,
      // Distinct targets: one open report per reporter/target
      // is enforced by a partial unique index.
      targetId: randomUUID(),
      reason: 'OTHER' as const,
      description: `Queue pagination fixture ${stamp} #${i + 1}`,
      status: 'OPEN' as const,
    })),
  });

  const adminContext = await loggedInContext(browser, admin);
  const page = await adminContext.newPage();
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Admin' })).toBeVisible();
  await page.getByRole('button', { name: 'Reports', exact: true }).click();
  await expect(page.getByText(/Page 1 of \d+ · \d+ total/)).toBeVisible();
  await assertNoOverflow(page);

  // Tab until the Next pager button is focused (bounded), then
  // activate it with the keyboard only.
  let focused = false;
  for (let i = 0; i < 80 && !focused; i++) {
    await page.keyboard.press('Tab');
    focused = await page.evaluate(
      () => document.activeElement?.getAttribute('aria-label') === 'Next page of reports',
    );
  }
  expect(focused).toBe(true);
  await page.keyboard.press('Enter');
  await expect(page.getByText(/Page 2 of \d+ · \d+ total/)).toBeVisible();

  // The next page load fails once: an error with Try again
  // appears instead of a stranded or silently stale queue.
  let failOnce = true;
  await page.route('**/api/v1/admin/reports*', async (route) => {
    if (failOnce && route.request().method() === 'GET') {
      failOnce = false;
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({
          statusCode: 500,
          code: 'INTERNAL_ERROR',
          message: 'Simulated failure for the recovery check.',
          requestId: 'f3-fixture',
        }),
      });
      return;
    }
    await route.continue();
  });
  await page.getByRole('button', { name: 'Previous page of reports' }).click();
  await expect(page.getByText('Simulated failure for the recovery check.')).toBeVisible();
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText(/Page 1 of \d+ · \d+ total/)).toBeVisible();
  await assertNoOverflow(page);
  await adminContext.close();
});
