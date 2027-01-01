import { randomBytes, createHash } from 'node:crypto';
import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { createPrismaClient } from '../apps/api/src/database/prisma-client';
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';

dotenv.config({ path: '.env' });

/**
 * Responsive sweep (overnight final review): key guest and
 * member pages at tablet, laptop and desktop widths must not
 * overflow horizontally and must render their main heading.
 * Phone width is covered by the mobile project specs; this spec
 * runs on the desktop project only and sets explicit viewports.
 */

const prisma = createPrismaClient(process.env.DATABASE_URL ?? '');

const VIEWPORTS = [
  { label: 'tablet', width: 768, height: 1024 },
  { label: 'laptop', width: 1280, height: 800 },
  { label: 'desktop', width: 1920, height: 1080 },
];

const GUEST_PAGES: { path: string; heading: RegExp }[] = [
  { path: '/', heading: /BorrowBox|Borrow/i },
  { path: '/browse', heading: /Browse/i },
  { path: '/login', heading: /Log in/i },
  { path: '/register', heading: /Register|Create/i },
  { path: '/safety', heading: /safety/i },
  { path: '/terms', heading: /Terms/i },
];

const MEMBER_PAGES: { path: string; heading: RegExp }[] = [
  { path: '/bookings', heading: /My bookings/i },
  { path: '/calendar', heading: /Booking calendar/i },
  { path: '/my-listings', heading: /My listings/i },
  { path: '/notifications', heading: /Notifications/i },
  { path: '/profile', heading: /Profile/i },
  { path: '/saved', heading: /Saved/i },
  { path: '/listings/new', heading: /listing/i },
];

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    const doc = document.documentElement;
    return doc.scrollWidth - doc.clientWidth;
  });
  expect(overflow).toBeLessThanOrEqual(1);
}

let memberEmail: string;
let sessionToken: string;
let csrfToken: string;

test.beforeAll(async () => {
  const stamp = Date.now();
  memberEmail = `playwright-responsive-${stamp}@borrowbox.local`;
  const passwordHash = await bcrypt.hash('TestPassword123456', 12);
  const user = await prisma.user.create({
    data: {
      email: memberEmail,
      passwordHash,
      displayName: 'Responsive Member',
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
  sessionToken = randomBytes(32).toString('hex');
  csrfToken = randomBytes(32).toString('hex');
  await prisma.session.create({
    data: {
      userId: user.id,
      tokenHash: createHash('sha256').update(sessionToken, 'utf8').digest('hex'),
      csrfTokenHash: createHash('sha256').update(csrfToken, 'utf8').digest('hex'),
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    },
  });
});

test.afterAll(async () => {
  await prisma.user.deleteMany({ where: { email: memberEmail } });
  await prisma.$disconnect();
});

test('guest and member pages fit tablet, laptop and desktop widths', async ({ browser }) => {
  test.skip(test.info().project.name !== 'chromium', 'explicit viewports; desktop project only');
  for (const viewport of VIEWPORTS) {
    const guestContext: BrowserContext = await browser.newContext({ viewport });
    const guestPage = await guestContext.newPage();
    for (const target of GUEST_PAGES) {
      await guestPage.goto(target.path);
      await expect(guestPage.getByRole('heading', { name: target.heading }).first()).toBeVisible();
      await expectNoHorizontalOverflow(guestPage);
    }
    await guestContext.close();

    const memberContext: BrowserContext = await browser.newContext({ viewport });
    await memberContext.addCookies([
      {
        name: 'borrowbox_session',
        value: sessionToken,
        domain: 'localhost',
        path: '/',
        httpOnly: true,
      },
      { name: 'borrowbox_csrf', value: csrfToken, domain: 'localhost', path: '/' },
    ]);
    const memberPage = await memberContext.newPage();
    for (const target of MEMBER_PAGES) {
      await memberPage.goto(target.path);
      await expect(memberPage.getByRole('heading', { name: target.heading }).first()).toBeVisible();
      await expectNoHorizontalOverflow(memberPage);
    }
    await memberContext.close();
  }
});
