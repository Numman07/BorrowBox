import { randomBytes, createHash } from 'node:crypto';
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { projectContext } from './context';
import { createPrismaClient } from '../apps/api/src/database/prisma-client';
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';

dotenv.config({ path: '.env' });

/**
 * Phase 7 browser journeys (communication).
 *
 * Two distinct users exchange booking-scoped messages through
 * the real UI and the thread survives a reload; the header bell
 * shows an unread count after a booking request; and the
 * messages page works on a phone without horizontal overflow.
 *
 * Users are seeded directly in the database with server-side
 * sessions (the same rows the login endpoint writes), as in the
 * Phase 5/6 journeys: the register/login endpoints share a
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
  // Conversations and messages cascade from the booking;
  // notifications cascade from the user rows.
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

test.beforeAll(async () => {
  const stamp = Date.now();
  owner = await seedUser(
    'Playwright Communication Lender',
    `playwright-communication-owner-${stamp}@borrowbox.local`,
  );
  borrower = await seedUser(
    'Playwright Communication Borrower',
    `playwright-communication-borrower-${stamp}@borrowbox.local`,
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
    'Playwright Communication Lender',
    `playwright-communication-owner-${stamp}@borrowbox.local`,
  );
  borrower = await seedUser(
    'Playwright Communication Borrower',
    `playwright-communication-borrower-${stamp}@borrowbox.local`,
  );
});

/** Create and publish a listing through the owner's browser. */
async function createPublishedListing(context: BrowserContext, title: string): Promise<void> {
  const page = await context.newPage();
  await page.goto('/listings/new');
  await expect(page.getByRole('heading', { name: 'Create a listing' })).toBeVisible();
  await page.getByLabel('Title').fill(title);
  await page.getByLabel('Description').fill('A cordless drill for the Playwright messages test.');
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

async function assertNoOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(overflow).toBe(false);
}

test('two users exchange messages and the thread survives a reload', async ({ browser }) => {
  test.skip(test.info().project.name !== 'chromium', 'messages journey runs on desktop only');
  const stamp = Date.now();
  const title = `Playwright Messages Drill ${stamp}`;
  const ownerContext = await loggedInContext(browser, owner);
  const borrowerContext = await loggedInContext(browser, borrower);

  await createPublishedListing(ownerContext, title);
  const borrowerPage = await requestBooking(borrowerContext, title);

  // Borrower opens the conversation from the booking detail page.
  await borrowerPage.getByRole('link', { name: 'Messages', exact: true }).click();
  await expect(
    borrowerPage.getByRole('heading', { name: 'Messages with Playwright Communication Lender' }),
  ).toBeVisible();
  await expect(borrowerPage.getByText('No messages yet.')).toBeVisible();
  await borrowerPage
    .getByPlaceholder('Write a message…')
    .fill('Hi! Can I pick it up on Saturday morning?');
  await borrowerPage.getByRole('button', { name: 'Send' }).click();
  await expect(borrowerPage.getByText('Hi! Can I pick it up on Saturday morning?')).toBeVisible();
  const messagesUrl = borrowerPage.url();

  // The owner sees the message in the same thread and replies.
  const ownerPage = await ownerContext.newPage();
  await ownerPage.goto(messagesUrl);
  await expect(ownerPage.getByText('Hi! Can I pick it up on Saturday morning?')).toBeVisible();
  await ownerPage.getByPlaceholder('Write a message…').fill('Saturday morning works for me.');
  await ownerPage.getByRole('button', { name: 'Send' }).click();
  await expect(ownerPage.getByText('Saturday morning works for me.')).toBeVisible();

  // Both messages survive a reload for the borrower.
  await borrowerPage.reload();
  await expect(borrowerPage.getByText('Hi! Can I pick it up on Saturday morning?')).toBeVisible();
  await expect(borrowerPage.getByText('Saturday morning works for me.')).toBeVisible();

  // The notifications page shows the request notification and
  // opening it marks nothing read.
  await ownerPage.goto('/notifications');
  await expect(ownerPage.getByText('New booking request')).toBeVisible();
  await ownerPage.reload();
  await expect(ownerPage.getByText('New booking request')).toBeVisible();
});

test('the header bell shows an unread count after a booking request', async ({ browser }) => {
  test.skip(test.info().project.name !== 'chromium', 'bell journey runs on desktop only');
  const stamp = Date.now();
  const title = `Playwright Bell Drill ${stamp}`;
  const ownerContext = await loggedInContext(browser, owner);
  const borrowerContext = await loggedInContext(browser, borrower);

  await createPublishedListing(ownerContext, title);

  const ownerPage = await ownerContext.newPage();
  await ownerPage.goto('/');
  await expect(ownerPage.getByRole('link', { name: 'Notifications' })).toBeVisible();

  await requestBooking(borrowerContext, title);

  // The bell refreshes on page load, so a reload shows the count.
  await ownerPage.reload();
  const bell = ownerPage.getByRole('link', { name: 'Notifications, 1 unread' });
  await expect(bell).toBeVisible();
  await expect(bell).toHaveAttribute('href', '/notifications');
  await bell.click();
  await expect(ownerPage.getByText('New booking request')).toBeVisible();
});

test('mobile: messages page without horizontal overflow', async ({ browser }) => {
  test.skip(test.info().project.name !== 'mobile', 'mobile messages runs on mobile only');
  const stamp = Date.now();
  const title = `Playwright Mobile Drill ${stamp}`;
  const ownerContext = await loggedInContext(browser, owner);
  const borrowerContext = await loggedInContext(browser, borrower);

  await createPublishedListing(ownerContext, title);
  const borrowerPage = await requestBooking(borrowerContext, title);
  await borrowerPage.getByRole('link', { name: 'Messages', exact: true }).click();
  await expect(
    borrowerPage.getByRole('heading', { name: 'Messages with Playwright Communication Lender' }),
  ).toBeVisible();
  await assertNoOverflow(borrowerPage);
  await borrowerPage
    .getByPlaceholder('Write a message…')
    .fill('Checking in from my phone — does Saturday still work?');
  await borrowerPage.getByRole('button', { name: 'Send' }).click();
  await expect(
    borrowerPage.getByText('Checking in from my phone — does Saturday still work?'),
  ).toBeVisible();
  await assertNoOverflow(borrowerPage);
});
