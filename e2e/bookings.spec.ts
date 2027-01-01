import { randomBytes, createHash } from 'node:crypto';
import { test, expect, type Browser, type BrowserContext } from '@playwright/test';
import { projectContext } from './context';
import { createPrismaClient } from '../apps/api/src/database/prisma-client';
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';

dotenv.config({ path: '.env' });

/**
 * Phase 5 browser journeys (booking engine).
 *
 * Two distinct users — a lender and a borrower — request, approve
 * and cancel through the real UI, plus a mobile request.
 *
 * The users are seeded directly in the database with server-side
 * sessions (the same rows the login endpoint writes), instead of
 * registering through the UI: the register and login endpoints
 * share a 5-per-IP rate-limit budget that the auth journey
 * already uses up in this run. No protection is weakened — the
 * browser still sends the real HttpOnly session cookie and the
 * CSRF cookie, and every mutation still passes the CSRF guard.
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
  owner = await seedUser('Playwright Lender', `playwright-bookings-owner-${stamp}@borrowbox.local`);
  borrower = await seedUser(
    'Playwright Borrower',
    `playwright-bookings-borrower-${stamp}@borrowbox.local`,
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
  owner = await seedUser('Playwright Lender', `playwright-bookings-owner-${stamp}@borrowbox.local`);
  borrower = await seedUser(
    'Playwright Borrower',
    `playwright-bookings-borrower-${stamp}@borrowbox.local`,
  );
});

/** Create and publish a listing through the owner's browser. */
async function createPublishedListing(context: BrowserContext, title: string): Promise<void> {
  const page = await context.newPage();
  await page.goto('/listings/new');
  await expect(page.getByRole('heading', { name: 'Create a listing' })).toBeVisible();
  await page.getByLabel('Title').fill(title);
  await page.getByLabel('Description').fill('A cordless drill for the Playwright booking test.');
  await page.getByLabel('Category').selectOption({ label: 'Tools' });
  await page.getByLabel(/Pickup area/).fill('Dhanmondi, Dhaka');
  await page.getByRole('button', { name: 'Publish item' }).click();
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  await page.close();
}

test('two users: borrower requests, owner approves', async ({ browser }) => {
  test.skip(test.info().project.name !== 'chromium', 'booking journey runs on desktop only');
  const stamp = Date.now();
  const title = `Playwright Booking Drill ${stamp}`;
  const ownerContext = await loggedInContext(browser, owner);
  const borrowerContext = await loggedInContext(browser, borrower);

  await createPublishedListing(ownerContext, title);

  // Borrower finds the listing and requests it.
  const borrowerPage = await borrowerContext.newPage();
  await borrowerPage.goto('/browse');
  await borrowerPage.getByRole('searchbox', { name: 'Search' }).fill(title);
  await expect(borrowerPage.getByText(title)).toBeVisible();
  await borrowerPage.getByRole('link', { name: title }).first().click();
  await expect(borrowerPage.getByRole('heading', { name: title })).toBeVisible();
  await borrowerPage.getByLabel('Start date').fill(dateInput(3));
  await borrowerPage.getByLabel('End date').fill(dateInput(6));
  await borrowerPage.getByRole('checkbox').check();
  await borrowerPage.getByRole('button', { name: 'Send booking request' }).click();
  await expect(borrowerPage.getByRole('heading', { name: title })).toBeVisible();
  await expect(borrowerPage.getByText('Pending')).toBeVisible();

  // Owner sees the incoming request and approves it.
  const ownerPage = await ownerContext.newPage();
  await ownerPage.goto('/bookings');
  await ownerPage.getByRole('tab', { name: 'Incoming requests' }).click();
  await expect(ownerPage.getByRole('link', { name: title })).toBeVisible();
  await ownerPage.getByRole('link', { name: title }).click();
  await expect(ownerPage.getByRole('button', { name: 'Approve request' })).toBeVisible();
  await ownerPage.getByRole('button', { name: 'Approve request' }).click();
  await expect(ownerPage.getByText('Approved').first()).toBeVisible();
  await expect(ownerPage.getByRole('button', { name: 'Approve request' })).toHaveCount(0);

  // The borrower sees the approval after a reload.
  await borrowerPage.reload();
  await expect(borrowerPage.getByText('Approved').first()).toBeVisible();

  await ownerContext.close();
  await borrowerContext.close();
});

test('borrower cancels a pending request', async ({ browser }) => {
  test.skip(test.info().project.name !== 'chromium', 'cancel journey runs on desktop only');
  const stamp = Date.now();
  const title = `Playwright Cancel Drill ${stamp}`;
  const ownerContext = await loggedInContext(browser, owner);
  const borrowerContext = await loggedInContext(browser, borrower);

  await createPublishedListing(ownerContext, title);

  const borrowerPage = await borrowerContext.newPage();
  await borrowerPage.goto('/browse');
  await borrowerPage.getByRole('searchbox', { name: 'Search' }).fill(title);
  await borrowerPage.getByRole('link', { name: title }).first().click();
  await borrowerPage.getByLabel('Start date').fill(dateInput(3));
  await borrowerPage.getByLabel('End date').fill(dateInput(6));
  await borrowerPage.getByRole('checkbox').check();
  await borrowerPage.getByRole('button', { name: 'Send booking request' }).click();
  await expect(borrowerPage.getByText('Pending')).toBeVisible();
  await borrowerPage.getByRole('button', { name: 'Cancel booking' }).click();
  await expect(borrowerPage.getByText('Cancelled').first()).toBeVisible();
  await expect(borrowerPage.getByRole('button', { name: 'Cancel booking' })).toHaveCount(0);

  await ownerContext.close();
  await borrowerContext.close();
});

test('mobile: request a booking without horizontal overflow', async ({ browser, page }) => {
  test.skip(test.info().project.name !== 'mobile', 'mobile request runs on mobile only');
  const stamp = Date.now();
  const title = `Playwright Mobile Drill ${stamp}`;
  const ownerContext = await loggedInContext(browser, owner);
  await createPublishedListing(ownerContext, title);
  await ownerContext.close();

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
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(overflow).toBe(false);
});
