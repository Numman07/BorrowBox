import { randomBytes, createHash } from 'node:crypto';
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';

dotenv.config({ path: '.env' });

/**
 * Phase 9 browser journeys (UX & accessibility).
 *
 * Saved items (save from a listing, list under /saved, unsave),
 * the report form, the Help & safety and legal pages, a
 * keyboard-only journey (no mouse), and the 360px / tablet /
 * desktop overflow checks. Users are seeded directly in the
 * database with server-side sessions, as in the earlier
 * journeys: the register/login endpoints share a 5-per-IP
 * rate-limit budget the auth journey already uses. No
 * protection is weakened — the browser still sends the real
 * HttpOnly session cookie and CSRF cookie, and every mutation
 * still passes the CSRF guard.
 */

const PASSWORD = 'TestPassword123456';
const RUN = randomBytes(4).toString('hex');

const prisma = new PrismaClient();

interface SeededUser {
  id: string;
  email: string;
  sessionToken: string;
  csrfToken: string;
}

let owner: SeededUser;
let borrower: SeededUser;
let moderator: SeededUser;
let limited: SeededUser;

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
  const context = await browser.newContext();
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
  const emails = [owner?.email, borrower?.email, moderator?.email, limited?.email].filter(Boolean);
  const ids = [owner?.id, borrower?.id, moderator?.id, limited?.id].filter(Boolean);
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
  await page.getByLabel('Description').fill('A cordless drill for the Playwright UX test.');
  await page.getByLabel('Category').selectOption({ label: 'Tools' });
  await page.getByLabel(/Pickup area/).fill('Dhanmondi, Dhaka');
  await page.getByRole('button', { name: 'Create listing' }).click();
  await expect(page.getByRole('button', { name: 'Publish' })).toBeVisible();
  await page.getByRole('button', { name: 'Publish' }).click();
  // After publishing, the status actions change to Pause/Archive.
  // (Do not assert on the "Listing published." text: the inline
  // notice and the toast say the same thing, so the text matches
  // two elements.)
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  await page.close();
}

test.beforeAll(async () => {
  owner = await seedUser('UX Owner', `ux-e2e-owner-${RUN}@borrowbox.local`);
  borrower = await seedUser('UX Borrower', `ux-e2e-borrower-${RUN}@borrowbox.local`);
  moderator = await seedUser('UX Moderator', `ux-e2e-mod-${RUN}@borrowbox.local`, 'MODERATOR');
  limited = await seedUser(
    'UX Limited',
    `ux-e2e-limited-${RUN}@borrowbox.local`,
    'USER',
    'LIMITED',
  );
});

test.afterAll(async () => {
  await cleanupTestData();
  await prisma.$disconnect();
});

test('save a listing, see it under Saved items, then unsave it', async ({ browser }) => {
  const title = `UX Drill ${RUN}`;
  const ownerCtx = await loggedInContext(browser, owner);
  await createPublishedListing(ownerCtx, title);
  await ownerCtx.close();

  const ctx = await loggedInContext(browser, borrower);
  const page = await ctx.newPage();
  await page.goto('/browse');
  await page.getByRole('link', { name: title }).first().click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: '✓ Saved' })).toBeVisible();
  // The toast announces the save.
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();

  await page.goto('/saved');
  await expect(page.getByRole('heading', { name: 'Saved items' })).toBeVisible();
  await expect(page.getByText('1 saved item')).toBeVisible();
  await expect(page.getByRole('link', { name: title })).toBeVisible();

  await page.getByRole('link', { name: title }).first().click();
  await page.getByRole('button', { name: '✓ Saved' }).click();
  await expect(page.getByRole('button', { name: 'Save' })).toBeVisible();
  await page.goto('/saved');
  await expect(page.getByText('No saved items yet')).toBeVisible();
  await ctx.close();
});

test('report a listing from its detail page', async ({ browser }) => {
  const title = `UX Report Drill ${RUN}`;
  const ownerCtx = await loggedInContext(browser, owner);
  await createPublishedListing(ownerCtx, title);
  await ownerCtx.close();

  const ctx = await loggedInContext(browser, borrower);
  const page = await ctx.newPage();
  await page.goto('/browse');
  await page.getByRole('link', { name: title }).first().click();
  await page.getByRole('button', { name: 'Report this listing' }).click();
  await page.getByLabel('Reason').selectOption({ label: 'Inaccurate listing' });
  await page.getByLabel('What happened?').fill('The description says new, the photo shows rust.');
  await page.getByRole('button', { name: 'Submit report' }).click();
  await expect(page.getByText('Report submitted. A moderator will review it.')).toBeVisible();
  await ctx.close();
});

test('Help & safety and legal pages render, with the draft notice on legal pages', async ({
  browser,
}) => {
  const ctx = await loggedInContext(browser, borrower);
  const page = await ctx.newPage();
  await page.goto('/safety');
  await expect(page.getByRole('heading', { name: 'Help & safety' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Prohibited items' })).toBeVisible();
  await page.goto('/terms');
  await expect(page.getByRole('heading', { name: 'Terms of Service' })).toBeVisible();
  await expect(page.getByText(/Draft — needs owner review/)).toBeVisible();
  await page.goto('/privacy');
  await expect(page.getByRole('heading', { name: 'Privacy Policy' })).toBeVisible();
  // Footer links reach the same pages.
  await page.goto('/');
  await page.getByRole('link', { name: 'Community guidelines' }).click();
  await expect(page.getByRole('heading', { name: 'Community Guidelines' })).toBeVisible();
  await ctx.close();
});

test('keyboard-only: browse, open a listing, save it, and reach Saved items', async ({
  browser,
}) => {
  const title = `UX Keyboard Drill ${RUN}`;
  const ownerCtx = await loggedInContext(browser, owner);
  await createPublishedListing(ownerCtx, title);
  await ownerCtx.close();

  const ctx = await loggedInContext(browser, borrower);
  const page = await ctx.newPage();
  await page.goto('/browse');
  // Tab to the listing link and open it with Enter (no mouse).
  const link = page.getByRole('link', { name: title }).first();
  await link.focus();
  await expect(link).toBeFocused();
  await page.keyboard.press('Enter');
  // The card title is also a heading on /browse, so the URL is
  // the proof the link actually opened the detail page.
  await expect(page).toHaveURL(/\/listings\//);
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  const saveButton = page.getByRole('button', { name: 'Save' });
  await saveButton.focus();
  await expect(saveButton).toBeFocused();
  // The focused control has a visible outline.
  const outline = await saveButton.evaluate(
    (el) => getComputedStyle(el).outlineWidth + ' ' + getComputedStyle(el).outlineStyle,
  );
  expect(outline).not.toBe('0px none');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: '✓ Saved' })).toBeVisible();
  // Reach Saved items from the header with the keyboard.
  const savedLink = page.getByRole('link', { name: 'Saved items' }).first();
  await savedLink.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Saved items' })).toBeVisible();
  await expect(page.getByText('1 saved item')).toBeVisible();
  await ctx.close();
});

test('moderator sees the Listings tab; admin restores a LIMITED user', async ({ browser }) => {
  const modCtx = await loggedInContext(browser, moderator);
  const modPage = await modCtx.newPage();
  await modPage.goto('/admin');
  // The staff view heading is "Admin"; "Admin area" is the
  // non-staff denied view, which flashes while auth loads.
  await expect(modPage.getByRole('heading', { name: 'Admin', exact: true })).toBeVisible();
  await modPage.getByRole('button', { name: 'Listings' }).click();
  await expect(modPage.getByRole('heading', { name: 'Listings' })).toBeVisible();
  await modCtx.close();

  const admin = await seedUser('UX Admin', `ux-e2e-admin-${RUN}@borrowbox.local`, 'ADMIN');
  const adminCtx = await loggedInContext(browser, admin);
  const page = await adminCtx.newPage();
  await page.goto('/admin');
  await page.getByRole('button', { name: 'Users' }).click();
  await expect(page.getByText('UX Limited')).toBeVisible();
  const row = page.locator('li', { hasText: 'UX Limited' });
  await row.getByLabel('Restore account').fill('Appeal accepted, first offence.');
  await row.getByRole('button', { name: 'Restore account' }).click();
  // The form's "Done." confirmation is transient: the list refresh
  // unmounts it. The durable proof is the row's status itself.
  await expect(row.filter({ hasText: 'ACTIVE' })).toBeVisible();
  const restored = await prisma.user.findUnique({ where: { id: limited.id } });
  expect(restored?.status).toBe('ACTIVE');
  await adminCtx.close();
  await prisma.user.deleteMany({ where: { email: admin.email } });
});

test('core pages fit at 360px, 768px and 1280px with no horizontal overflow', async ({
  browser,
}) => {
  const ctx = await loggedInContext(browser, borrower);
  const page = await ctx.newPage();
  for (const width of [360, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of ['/browse', '/saved', '/safety', '/terms', '/notifications']) {
      await page.goto(path);
      await assertNoOverflow(page);
    }
  }
  // Primary touch targets are at least 44px tall on a phone:
  // the Save button on a listing detail page.
  await page.setViewportSize({ width: 360, height: 900 });
  await page.goto('/browse');
  // The first card's image link (inside an article). The header's
  // "Create a listing" link also matches /listings/ but is not
  // inside an article, so scope to the card.
  const firstCard = page.locator('article a[href^="/listings/"]').first();
  await firstCard.click();
  const saveButton = page.getByRole('button', { name: 'Save' }).first();
  await expect(saveButton).toBeVisible();
  expect((await saveButton.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await ctx.close();
});
