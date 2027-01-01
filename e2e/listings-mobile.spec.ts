import { test, expect } from '@playwright/test';
import { createPrismaClient } from '../apps/api/src/database/prisma-client';
import dotenv from 'dotenv';

dotenv.config({ path: '.env' });
const prisma = createPrismaClient(process.env.DATABASE_URL ?? '');

/**
 * Phase 4 mobile journey (Pixel 7, 360px-class viewport):
 * register, create a listing on a phone-sized screen, and check
 * the browse page has no horizontal overflow.
 *
 * Registers once (auto-login); makes no login attempts, so it
 * stays clear of the login rate limit the auth journey uses up.
 */

const PASSWORD = 'TestPassword123456';

test('mobile: register and create a listing without horizontal overflow', async ({ page }) => {
  test.skip(
    test.info().project.name !== 'mobile',
    'mobile journey runs on the mobile project only',
  );
  const stamp = Date.now();
  const title = `Mobile Drill ${stamp}`;
  const email = `playwright-listings-mobile-${stamp}@borrowbox.local`;

  await page.goto('/register');
  await page.getByLabel('Display name').fill('Mobile Lender');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password (at least 8 characters)').fill(PASSWORD);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  // Lending requires a verified email; mark this test account
  // verified directly (the emailed-link flow is covered by the
  // auth journey).
  await prisma.user.update({ where: { email }, data: { emailVerifiedAt: new Date() } });

  await page.goto('/listings/new');
  await page.getByLabel('Title').fill(title);
  await page.getByLabel('Description').fill('A cordless drill created from a phone.');
  await page.getByLabel('Category').selectOption({ label: 'Tools' });
  await page.getByLabel(/Pickup area/).fill('Dhanmondi, Dhaka');
  // One-page flow: one click creates, uploads any photos and
  // publishes, landing on the live listing page.
  await page.getByRole('button', { name: 'Publish item' }).click();
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();

  // The published listing survives a reload.
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();

  // And it is listed in My listings after the reload.
  await page.goto('/my-listings');
  await expect(page.getByRole('link', { name: title, exact: true })).toBeVisible();

  // No horizontal overflow on the edit page or the browse page.
  for (const url of ['/listings/new', '/browse']) {
    await page.goto(url);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
  }
  await page.goto(`/browse?q=${encodeURIComponent(title)}`);
  await expect(page.getByRole('link', { name: title, exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page.getByRole('banner').getByRole('link', { name: 'Log in' })).toBeVisible();
});
