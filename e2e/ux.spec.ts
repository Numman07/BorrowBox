import { randomBytes, createHash } from 'node:crypto';
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { projectContext } from './context';
import { createPrismaClient } from '../apps/api/src/database/prisma-client';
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

const prisma = createPrismaClient(process.env.DATABASE_URL ?? '');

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
      mfaVerifiedAt: role !== 'USER' ? new Date() : null,
    },
  });
  if (role !== 'USER') {
    await prisma.mfaCredential.create({
      data: { userId: user.id, secretCiphertext: 'e2e-test-only', confirmedAt: new Date() },
    });
  }
  return { id: user.id, email, sessionToken, csrfToken };
}

async function loggedInContext(
  browser: Browser,
  user: SeededUser,
  viewport?: { width: number; height: number },
): Promise<BrowserContext> {
  const context =
    viewport === undefined
      ? await projectContext(browser)
      : await browser.newContext({ viewport, isMobile: true, hasTouch: true });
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
  // One-page flow publishes in one click and lands on the
  // live listing page.
  await page.getByRole('button', { name: 'Publish item' }).click();
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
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
  // Correction (review D3): the old heading assertion passed on
  // the browse page's H3 during navigation, and the Save locator
  // then matched 14 card buttons (strict-mode violation). Wait
  // for the detail URL and the level-1 heading with the exact
  // title first, so the Save button below is the detail page's
  // own — and capture the listing ID from the URL to confirm
  // the right listing afterwards.
  await page.waitForURL('**/listings/*');
  await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible();
  const listingSlug = page.url().split('/').pop();
  expect(listingSlug).toBeTruthy();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: '✓ Saved' })).toBeVisible();
  // The toast announces the save.
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();

  await page.goto('/saved');
  await expect(page.getByRole('heading', { name: 'Saved items' })).toBeVisible();
  await expect(page.getByText('1 saved item')).toBeVisible();
  // The saved card has two links to the same listing (image +
  // title), so confirm the title link and its href.
  const savedLink = page.getByRole('link', { name: title, exact: true });
  await expect(savedLink).toBeVisible();
  await expect(savedLink).toHaveAttribute('href', `/listings/${listingSlug}`);

  await savedLink.click();
  await page.waitForURL(`**/listings/${listingSlug}`);
  await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible();
  await page.getByRole('button', { name: '✓ Saved' }).click();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeVisible();
  await page.goto('/saved');
  await expect(page.getByText('No saved items yet')).toBeVisible();
  await expect(page.locator(`a[href="/listings/${listingSlug}"]`)).toHaveCount(0);
  await ctx.close();
});

test('the save toast never covers the booking submit button', async ({ browser }) => {
  // Correction (review B): the old bottom-right toast covered
  // the booking submit button while it was visible. The toast
  // now sits top-right; while it is showing, the submit button
  // must stay visible, unobstructed and clickable — on both
  // the desktop and the mobile project.
  const title = `UX Toast Drill ${RUN}`;
  const ownerCtx = await loggedInContext(browser, owner);
  await createPublishedListing(ownerCtx, title);
  await ownerCtx.close();

  const ctx = await loggedInContext(browser, borrower);
  const page = await ctx.newPage();
  await page.goto('/browse');
  await page.getByRole('link', { name: title }).first().click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  // Fill the booking dates first, so the submit button is
  // ready to be clicked while the toast is visible.
  const start = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const end = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  await page.getByLabel('Start date').fill(start);
  await page.getByLabel('End date').fill(end);
  await page.getByLabel(/accept the pickup rules/i).check();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: '✓ Saved' })).toBeVisible();
  const toast = page.getByRole('status').filter({ hasText: 'Saved' });
  await expect(toast).toBeVisible();
  const submit = page.getByRole('button', { name: 'Send booking request' });
  await expect(submit).toBeVisible();
  await expect(submit).toBeEnabled();
  // The toast and the submit button must not overlap at all.
  const toastBox = await toast.boundingBox();
  const submitBox = await submit.boundingBox();
  expect(toastBox).not.toBeNull();
  expect(submitBox).not.toBeNull();
  const overlaps =
    toastBox!.x < submitBox!.x + submitBox!.width &&
    toastBox!.x + toastBox!.width > submitBox!.x &&
    toastBox!.y < submitBox!.y + submitBox!.height &&
    toastBox!.y + toastBox!.height > submitBox!.y;
  expect(overlaps).toBe(false);
  // And the button really receives the click while the toast
  // is still showing: the booking is created.
  await submit.click();
  await expect(page).toHaveURL(/\/bookings\//);
  await ctx.close();
});

test('mobile header: every navigation item is visible and reachable at the mobile width', async ({
  browser,
}) => {
  // Correction (review D4): the mobile Saved/Admin screenshots
  // showed a squeezed account header, a line-wrapped Log out
  // button and a partially visible nav item. The header now
  // compacts (short Profile label, dot-only API badge, nowrap
  // Log out) and the mobile nav wraps instead of scrolling, so
  // every item is visible without scrolling. This test checks
  // focus visibility and reachability, not just document width.
  // The project's mobile device is a Pixel 7 (412px wide), not
  // the 390px of the review screenshots — the bounds below use
  // the project's own viewport.
  test.skip(test.info().project.name !== 'mobile', 'mobile header runs on the mobile project only');
  const ctx = await loggedInContext(browser, borrower);
  const page = await ctx.newPage();
  await page.goto('/browse');
  await expect(page.getByRole('banner')).toBeVisible();
  await assertNoOverflow(page);

  const nav = page.getByRole('navigation', { name: 'Mobile navigation' });
  // Member links render after the session resolves.
  await expect(nav.getByRole('link', { name: 'Saved' })).toBeVisible();
  const links = nav.getByRole('link');
  const count = await links.count();
  expect(count).toBeGreaterThanOrEqual(5);
  const viewport = page.viewportSize();
  expect(viewport?.width).toBe(test.info().project.use.viewport?.width);
  const width = viewport!.width;
  for (let i = 0; i < count; i += 1) {
    const link = links.nth(i);
    await expect(link).toBeVisible();
    const box = await link.boundingBox();
    expect(box).not.toBeNull();
    // Fully inside the viewport: no partially visible item.
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width);
    // Reachable by keyboard, with a visible focus outline.
    await link.focus();
    await expect(link).toBeFocused();
    const outline = await link.evaluate(
      (el) => getComputedStyle(el).outlineWidth + ' ' + getComputedStyle(el).outlineStyle,
    );
    expect(outline).not.toBe('0px none');
  }

  // The Log out button stays on one line and inside the header.
  const logout = page.getByRole('button', { name: 'Log out' });
  await expect(logout).toBeVisible();
  const logoutBox = await logout.boundingBox();
  expect(logoutBox).not.toBeNull();
  expect(logoutBox!.x + logoutBox!.width).toBeLessThanOrEqual(width);
  const wraps = await logout.evaluate((el) => el.scrollHeight > el.clientHeight + 1);
  expect(wraps).toBe(false);

  // The account row (logo, bell, Profile, Log out) must
  // not overlap either. The 390px corrections screenshot caught
  // the "Notifications" word overlapping the logo — the nav
  // checks above cannot see that, because the overlap stays
  // inside the document width. Each item's box must end before
  // the next one starts.
  async function assertHeaderRow(target: Page, targetWidth: number): Promise<void> {
    const banner = target.getByRole('banner');
    const items = [
      banner.locator('a[href="/"]'),
      banner.getByRole('link', { name: /Notifications/ }),
      banner.getByRole('link', { name: 'Profile' }),
      banner.getByRole('button', { name: 'Log out' }),
    ];
    let previousRight = 0;
    for (const item of items) {
      await expect(item).toBeVisible();
      const box = await item.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(previousRight - 1);
      expect(box!.x + box!.width).toBeLessThanOrEqual(targetWidth);
      previousRight = box!.x + box!.width;
    }
  }
  await assertHeaderRow(page, width);
  await ctx.close();

  // The review screenshots were 390px wide and the project's
  // mobile viewport is 412px, so repeat the header-row checks
  // at 390px in a manual context.
  const narrowCtx = await loggedInContext(browser, borrower, { width: 390, height: 844 });
  const narrowPage = await narrowCtx.newPage();
  await narrowPage.goto('/browse');
  await expect(narrowPage.getByRole('banner')).toBeVisible();
  await assertNoOverflow(narrowPage);
  await assertHeaderRow(narrowPage, 390);
  await narrowCtx.close();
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
  // Same detail-page proof as the save journey (review D3):
  // the detail URL plus the level-1 heading, before touching
  // a detail-only control.
  await page.waitForURL('**/listings/*');
  await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible();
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
  // The card title is also a heading on /browse, so the URL and
  // the level-1 heading together prove the link opened the
  // detail page (review D3).
  await expect(page).toHaveURL(/\/listings\//);
  await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible();
  const listingSlug = page.url().split('/').pop();
  const saveButton = page.getByRole('button', { name: /^(Save|Saved)$/ });
  await saveButton.focus();
  await expect(saveButton).toBeFocused();
  // The focused control has a visible outline.
  const outline = await saveButton.evaluate(
    (el) => getComputedStyle(el).outlineWidth + ' ' + getComputedStyle(el).outlineStyle,
  );
  expect(outline).not.toBe('0px none');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: '✓ Saved' })).toBeVisible();
  // Reach Saved items from the navigation with the keyboard:
  // on desktop it lives inside the header Menu, on mobile in
  // the bottom nav.
  const menuSummary = page.locator('summary', { hasText: 'Menu' });
  if (await menuSummary.isVisible()) {
    await menuSummary.focus();
    await expect(menuSummary).toBeFocused();
    await page.keyboard.press('Enter');
  }
  const savedLink = page.getByRole('link', { name: /Saved/ }).filter({ visible: true }).first();
  await expect(savedLink).toBeVisible();
  await savedLink.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Saved items' })).toBeVisible();
  // The count depends on other tests' leftovers when a run
  // fails midway, so confirm this listing by its own title
  // link and href instead of asserting an exact total.
  const savedTitleLink = page.getByRole('link', { name: title, exact: true });
  await expect(savedTitleLink).toBeVisible();
  await expect(savedTitleLink).toHaveAttribute('href', `/listings/${listingSlug}`);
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
  // the Save button on a listing detail page. Create the
  // listing in this test so browse state from earlier tests
  // (own listings, saved state, empty results) cannot decide
  // which button gets measured.
  const title = `UX Touch Drill ${RUN}`;
  const ownerCtx = await loggedInContext(browser, owner);
  await createPublishedListing(ownerCtx, title);
  await ownerCtx.close();
  await page.setViewportSize({ width: 360, height: 900 });
  await page.goto('/browse');
  await page.getByRole('link', { name: title }).first().click();
  // Wait for the detail page so we never measure the outgoing
  // browse card's button (CI run 49352240184 measured 0px).
  await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible();
  const saveButton = page.getByRole('button', { name: 'Save', exact: true });
  await expect(saveButton).toBeVisible();
  await expect
    .poll(async () => (await saveButton.boundingBox())?.height ?? 0)
    .toBeGreaterThanOrEqual(44);
  await ctx.close();
});
