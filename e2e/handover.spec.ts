import { randomBytes, createHash } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { projectContext } from './context';
import { createPrismaClient } from '../apps/api/src/database/prisma-client';
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';

dotenv.config({ path: '.env' });

/**
 * Phase 6 browser journeys (handover, return, disputes).
 *
 * Two distinct users — a lender and a borrower — finish the full
 * lifecycle through the real UI, and separately exercise the
 * dispute path with private evidence. Plus a mobile lifecycle
 * check without horizontal overflow.
 *
 * Users are seeded directly in the database with server-side
 * sessions (the same rows the login endpoint writes), as in the
 * Phase 5 bookings journey: the register/login endpoints share
 * a 5-per-IP rate-limit budget the auth journey already uses.
 * No protection is weakened — the browser still sends the real
 * HttpOnly session cookie and CSRF cookie, and every mutation
 * still passes the CSRF guard.
 */

const PASSWORD = 'TestPassword123456';

const prisma = createPrismaClient(process.env.DATABASE_URL ?? '');

/** A 1x1 transparent PNG, for the evidence upload. */
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

interface SeededUser {
  id: string;
  email: string;
  sessionToken: string;
  csrfToken: string;
}

let owner: SeededUser;
let borrower: SeededUser;

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

async function seedUser(displayName: string, email: string): Promise<SeededUser> {
  const passwordHash = await bcrypt.hash(PASSWORD, 12);
  const user = await prisma.user.create({
    data: {
      email,
      passwordHash,
      displayName,
      role: 'USER',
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
    },
  });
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
  const emails = [owner?.email, borrower?.email].filter(Boolean);
  if (emails.length === 0) return;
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
  // Disputes restrict booking deletion; evidence rows have no
  // database foreign key, so remove both before the bookings.
  await prisma.dispute.deleteMany({ where: { bookingId: { in: bookingIds } } });
  const evidence = await prisma.attachment.findMany({
    where: { targetType: 'BOOKING', targetId: { in: bookingIds } },
    select: { storageKey: true },
  });
  for (const row of evidence) {
    await rm(join(process.cwd(), 'uploads', row.storageKey), { force: true }).catch(
      () => undefined,
    );
  }
  await prisma.attachment.deleteMany({
    where: { targetType: 'BOOKING', targetId: { in: bookingIds } },
  });
  await prisma.booking.deleteMany({ where: { listingId: { in: ids } } });
  await prisma.listing.deleteMany({ where: { id: { in: ids } } });
  await prisma.user.deleteMany({ where: { email: { in: emails } } });
}

/** A date `days` from today, as YYYY-MM-DD for a date input. */
function dateInput(days: number): string {
  const date = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return date.toISOString().slice(0, 10);
}

test.beforeAll(async () => {
  const stamp = Date.now();
  owner = await seedUser(
    'Playwright Handover Lender',
    `playwright-handover-owner-${stamp}@borrowbox.local`,
  );
  borrower = await seedUser(
    'Playwright Handover Borrower',
    `playwright-handover-borrower-${stamp}@borrowbox.local`,
  );
});

test.afterAll(async () => {
  await cleanupTestData();
  await prisma.$disconnect();
});

test.afterEach(async () => {
  await cleanupTestData();
  // Re-seed: cleanupTestData deletes the users, so the next test
  // needs fresh accounts and sessions.
  const stamp = Date.now();
  owner = await seedUser(
    'Playwright Handover Lender',
    `playwright-handover-owner-${stamp}@borrowbox.local`,
  );
  borrower = await seedUser(
    'Playwright Handover Borrower',
    `playwright-handover-borrower-${stamp}@borrowbox.local`,
  );
});

/** Create and publish a listing through the owner's browser. */
async function createPublishedListing(context: BrowserContext, title: string): Promise<void> {
  const page = await context.newPage();
  await page.goto('/listings/new');
  await expect(page.getByRole('heading', { name: 'Create a listing' })).toBeVisible();
  await page.getByLabel('Title').fill(title);
  await page.getByLabel('Description').fill('A cordless drill for the Playwright handover test.');
  await page.getByLabel('Category').selectOption({ label: 'Tools' });
  await page.getByLabel(/Pickup area/).fill('Dhanmondi, Dhaka');
  await page.getByRole('button', { name: 'Publish item' }).click();
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  await page.close();
}

/** Borrower requests the listing; returns on the booking detail page. */
async function requestBooking(context: BrowserContext, title: string) {
  const page = await context.newPage();
  await page.goto('/browse');
  await page.getByRole('searchbox', { name: 'Search' }).fill(title);
  await expect(page.getByText(title)).toBeVisible();
  await page.getByRole('link', { name: title }).first().click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await page.getByLabel('Start date').fill(dateInput(3));
  await page.getByLabel('End date').fill(dateInput(6));
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Send booking request' }).click();
  await expect(page.getByText('Pending')).toBeVisible();
  return page;
}

async function openBookingFromList(context: BrowserContext, title: string) {
  const page = await context.newPage();
  await page.goto('/bookings');
  await page.getByRole('tab', { name: 'Incoming requests' }).click();
  await expect(page.getByRole('link', { name: title })).toBeVisible();
  await page.getByRole('link', { name: title }).click();
  return page;
}

async function assertNoOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(overflow).toBe(false);
}

test('two users finish the full lifecycle: approve, ready, collect, return, complete', async ({
  browser,
}) => {
  test.skip(test.info().project.name !== 'chromium', 'lifecycle journey runs on desktop only');
  const stamp = Date.now();
  const title = `Playwright Handover Drill ${stamp}`;
  const ownerContext = await loggedInContext(browser, owner);
  const borrowerContext = await loggedInContext(browser, borrower);

  await createPublishedListing(ownerContext, title);
  const borrowerPage = await requestBooking(borrowerContext, title);

  // Owner approves, then marks the item ready for pickup with
  // condition notes.
  const ownerPage = await openBookingFromList(ownerContext, title);
  await expect(ownerPage.getByRole('button', { name: 'Approve request' })).toBeVisible();
  await ownerPage.getByRole('button', { name: 'Approve request' }).click();
  await expect(ownerPage.getByText('Approved').first()).toBeVisible();
  await ownerPage.getByLabel(/Condition notes/).fill('Lens cap on, battery charged.');
  await ownerPage.getByRole('button', { name: 'Mark ready for pickup' }).click();
  await expect(ownerPage.getByText('Ready for pickup').first()).toBeVisible();
  await expect(ownerPage.getByText('Handover checklist')).toBeVisible();
  // The notes appear twice: in the checklist and as the
  // READY_FOR_PICKUP event's note in the timeline.
  await expect(ownerPage.getByText('Lens cap on, battery charged.').first()).toBeVisible();

  // Borrower confirms the pickup; the booking becomes active.
  await borrowerPage.reload();
  await expect(borrowerPage.getByText('Ready for pickup').first()).toBeVisible();
  await borrowerPage.getByRole('button', { name: 'Confirm pickup' }).click();
  await expect(borrowerPage.getByText('Active').first()).toBeVisible();
  await expect(borrowerPage.getByText('Handover checklist')).toBeVisible();

  // Borrower requests the return; owner confirms it.
  await borrowerPage.getByLabel(/Condition notes/).fill('Returned in the same condition.');
  await borrowerPage.getByRole('button', { name: 'Request return' }).click();
  await expect(borrowerPage.getByText('Return requested').first()).toBeVisible();
  await ownerPage.reload();
  await expect(ownerPage.getByText('Return requested').first()).toBeVisible();
  await ownerPage.getByRole('button', { name: 'Confirm return' }).click();
  await expect(ownerPage.getByText('Completed').first()).toBeVisible();

  // The timeline is coherent and survives a reload. The
  // timeline is the page's only <ol>; the badge, checklist
  // and section labels reuse the same words, so scope the
  // assertions to it instead of matching page-wide text.
  const timelineItems = ownerPage.locator('ol li');
  await expect(timelineItems).toHaveCount(6);
  await expect(timelineItems.nth(3)).toContainText('Collected');
  await expect(timelineItems.nth(4)).toContainText('Return requested');
  await expect(timelineItems.nth(5)).toContainText('Completed');
  await ownerPage.reload();
  await expect(ownerPage.getByText('Completed').first()).toBeVisible();
  // Completed bookings stay disputable for 7 days after return
  // (blueprint §4.3), so the dispute action is still offered.
  await expect(ownerPage.getByRole('button', { name: /dispute/i }).first()).toBeVisible();
  await borrowerPage.reload();
  await expect(borrowerPage.getByText('Completed').first()).toBeVisible();

  await ownerContext.close();
  await borrowerContext.close();
});

test('dispute path: borrower disputes an active booking and adds private evidence', async ({
  browser,
}) => {
  test.skip(test.info().project.name !== 'chromium', 'dispute journey runs on desktop only');
  const stamp = Date.now();
  const title = `Playwright Dispute Drill ${stamp}`;
  const ownerContext = await loggedInContext(browser, owner);
  const borrowerContext = await loggedInContext(browser, borrower);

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

  // Borrower adds a private evidence photo first.
  await borrowerPage
    .getByLabel(/Add an evidence photo/)
    .setInputFiles({ name: 'crack.png', mimeType: 'image/png', buffer: PNG_1X1 });
  await borrowerPage.getByRole('button', { name: 'Upload evidence' }).click();
  await expect(borrowerPage.getByRole('link', { name: 'Evidence photo' })).toBeVisible();

  // Then opens the dispute; the booking blocks.
  await borrowerPage.getByRole('button', { name: 'Open a dispute' }).click();
  await borrowerPage
    .getByLabel(/Reason for the dispute/)
    .fill('Item arrived with a cracked casing');
  await borrowerPage.getByLabel(/Details \(optional\)/).fill('There is a visible crack.');
  await borrowerPage.getByRole('button', { name: 'Open dispute' }).click();
  await expect(borrowerPage.getByText('Disputed').first()).toBeVisible();
  await expect(borrowerPage.getByText('Disputes')).toBeVisible();
  // The reason appears twice: in the Disputes section and as
  // the DISPUTED event's note in the timeline.
  await expect(borrowerPage.getByText('Item arrived with a cracked casing').first()).toBeVisible();
  // The full section sentence (the Actions panel's blocked
  // message starts differently, so only the section matches).
  await expect(
    borrowerPage.getByText('A disputed booking stays blocked until a moderator resolves it.'),
  ).toBeVisible();
  await expect(borrowerPage.getByRole('button', { name: 'Request return' })).toHaveCount(0);
  await expect(borrowerPage.getByRole('button', { name: 'Open a dispute' })).toHaveCount(0);

  // The owner sees the same blocked state after a reload, and
  // can see the evidence photo too.
  await ownerPage.reload();
  await expect(ownerPage.getByText('Disputed').first()).toBeVisible();
  await expect(ownerPage.getByRole('link', { name: 'Evidence photo' })).toBeVisible();
  await expect(ownerPage.getByRole('button', { name: 'Confirm return' })).toHaveCount(0);

  await ownerContext.close();
  await borrowerContext.close();
});

test('mobile: lifecycle steps without horizontal overflow', async ({ browser, page }) => {
  test.skip(test.info().project.name !== 'mobile', 'mobile lifecycle runs on mobile only');
  const stamp = Date.now();
  const title = `Playwright Mobile Handover ${stamp}`;
  const ownerContext = await loggedInContext(browser, owner);
  await createPublishedListing(ownerContext, title);
  await ownerContext.close();

  // Correction (review D5): the manual context must carry the
  // Pixel 7 viewport — verify it against the project's own
  // viewport, instead of assuming the mobile project gave it one.
  const mobileProbe = await loggedInContext(browser, borrower);
  const probePage = await mobileProbe.newPage();
  expect(probePage.viewportSize()).toEqual(test.info().project.use.viewport);
  await probePage.close();
  await mobileProbe.close();

  // The mobile project's page already has the Pixel 7 viewport;
  // give it the borrower's session before navigating.
  await page.context().addCookies([
    {
      name: 'borrowbox_session',
      value: borrower.sessionToken,
      domain: 'localhost',
      path: '/',
      httpOnly: true,
    },
    {
      name: 'borrowbox_csrf',
      value: borrower.csrfToken,
      domain: 'localhost',
      path: '/',
    },
  ]);
  await page.goto('/browse');
  await page.getByRole('searchbox', { name: 'Search' }).fill(title);
  await page.getByRole('link', { name: title }).first().click();
  await page.getByLabel('Start date').fill(dateInput(3));
  await page.getByLabel('End date').fill(dateInput(6));
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Send booking request' }).click();
  await expect(page.getByText('Pending')).toBeVisible();
  await assertNoOverflow(page);

  // Owner approves and marks ready from a fresh desktop-sized
  // context is not available here; instead drive the rest
  // through the mobile page's own session by switching the
  // cookies to the owner's session.
  await page.context().clearCookies();
  await page.context().addCookies([
    {
      name: 'borrowbox_session',
      value: owner.sessionToken,
      domain: 'localhost',
      path: '/',
      httpOnly: true,
    },
    {
      name: 'borrowbox_csrf',
      value: owner.csrfToken,
      domain: 'localhost',
      path: '/',
    },
  ]);
  await page.goto('/bookings');
  await page.getByRole('tab', { name: 'Incoming requests' }).click();
  await page.getByRole('link', { name: title }).click();
  await page.getByRole('button', { name: 'Approve request' }).click();
  await expect(page.getByText('Approved').first()).toBeVisible();
  await assertNoOverflow(page);
  await page.getByRole('button', { name: 'Mark ready for pickup' }).click();
  await expect(page.getByText('Ready for pickup').first()).toBeVisible();
  await assertNoOverflow(page);
});
