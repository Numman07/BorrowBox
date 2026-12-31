import { test, expect } from '@playwright/test';
import { createPrismaClient } from '../apps/api/src/database/prisma-client';
import dotenv from 'dotenv';

dotenv.config({ path: '.env' });
const prisma = createPrismaClient(process.env.DATABASE_URL ?? '');

/**
 * Phase 4 browser journeys (listings & discovery).
 *
 * Guest: browse, search, open a seeded listing, see the owner
 * summary and availability, and the honest Phase 5 booking note.
 * Owner: register, create a listing, upload a photo, publish it,
 * see it in search, then pause it and see it disappear.
 *
 * Runs against the real API and the isolated development database.
 * Registers once (auto-login); makes no login attempts, so it
 * stays clear of the login rate limit the auth journey uses up.
 */

const PASSWORD = 'TestPassword123456';

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

test('guest can browse, search and open a listing', async ({ page }) => {
  test.skip(test.info().project.name !== 'chromium', 'guest journey runs on desktop only');
  await page.goto('/browse');
  await expect(page.getByRole('heading', { name: 'Browse listings' })).toBeVisible();
  await expect(page.getByText('Canon EOS 2000D DSLR Camera')).toBeVisible();
  // The seed photo must actually load (CORP regression): a broken
  // <img> is still "visible" to Playwright, so check its pixels.
  await expect(
    page.getByRole('img', { name: 'Canon EOS 2000D DSLR Camera' }).first(),
  ).toHaveJSProperty('naturalWidth', 800);

  // Full-text search: camera matches the camera and the tripod.
  await page.getByRole('searchbox', { name: 'Search' }).fill('camera');
  await expect(page.getByText('Camera Tripod Stand')).toBeVisible();
  await expect(page.getByText('Canon EOS 2000D DSLR Camera')).toBeVisible();
  await expect(page.getByText('Introductory Physics Textbook')).toHaveCount(0);

  // Clear the search and open the Canon detail page.
  await page.getByRole('button', { name: 'Clear filters' }).first().click();
  await page.getByRole('link', { name: 'Canon EOS 2000D DSLR Camera' }).first().click();
  await expect(page.getByRole('heading', { name: 'Canon EOS 2000D DSLR Camera' })).toBeVisible();
  await expect(page.getByText('300 BDT (optional fee)')).toBeVisible();
  await expect(page.getByText('Ayesha Rahman')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Availability' })).toBeVisible();
  // Booking is Phase 5: guests are sent to log in, not to a fake form.
  await expect(page.getByRole('link', { name: 'Log in to request this item' })).toBeVisible();
});

test('owner creates, photographs, publishes, then pauses a listing', async ({ page }) => {
  test.skip(test.info().project.name !== 'chromium', 'owner journey runs on desktop only');
  const stamp = Date.now();
  const title = `Playwright Drill ${stamp}`;
  const email = `playwright-listings-${stamp}@borrowbox.local`;

  await page.goto('/register');
  await page.getByLabel('Display name').fill('Playwright Lender');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password (at least 12 characters)').fill(PASSWORD);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Your profile' })).toBeVisible();
  // Lending requires a verified email; mark this test account
  // verified directly (the emailed-link flow is covered by the
  // auth journey).
  await prisma.user.update({ where: { email }, data: { emailVerifiedAt: new Date() } });

  // Create the listing as a draft.
  await page.goto('/listings/new');
  await expect(page.getByRole('heading', { name: 'Create a listing' })).toBeVisible();
  await page.getByLabel('Title').fill(title);
  await page.getByLabel('Description').fill('A cordless drill for the Playwright test run.');
  await page.getByLabel('Category').selectOption({ label: 'Tools' });
  await page.getByLabel(/Pickup area/).fill('Dhanmondi, Dhaka');
  await page.getByRole('button', { name: 'Create listing' }).click();
  await expect(page.getByText('Listing created as a draft.')).toBeVisible();

  // Upload a photo; it appears in the photo list.
  await page
    .getByLabel('Add photos')
    .setInputFiles({ name: 'pixel.png', mimeType: 'image/png', buffer: PNG_1X1 });
  await page.getByRole('button', { name: 'Upload 1 photo' }).click();
  await expect(page.getByText('Photos uploaded.')).toBeVisible();
  await expect(page.getByRole('img', { name: title }).first()).toBeVisible();

  // Publish, then check it appears in public search.
  await page.getByRole('button', { name: 'Publish' }).click();
  await expect(page.getByText('Listing published.')).toBeVisible();
  await page.goto(`/browse?q=${encodeURIComponent(title)}`);
  await expect(page.getByText(title)).toBeVisible();

  // The public detail page shows the photo and the owner panel.
  await page.getByRole('link', { name: title }).first().click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(page.getByText('This is your listing.')).toBeVisible();
  const photo = page.getByRole('img', { name: title }).first();
  await expect(photo).toBeVisible();
  // The photo must actually load, not just exist as an <img>:
  // Helmet's default CORP header once made browsers refuse it.
  await expect(photo).toHaveJSProperty('naturalWidth', 1);

  // Pause from the edit page; the listing leaves public search.
  await page.getByRole('link', { name: 'Edit listing' }).click();
  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(page.getByText('Listing paused.')).toBeVisible();
  await page.goto(`/browse?q=${encodeURIComponent(title)}`);
  await expect(page.getByText('No listings match your search')).toBeVisible();
});
