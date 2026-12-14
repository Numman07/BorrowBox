import { test, expect } from '@playwright/test';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Phase 3 browser journey: register → verify email via the local
 * outbox → edit profile → log out → failed login → log in → change
 * password → log in with the new password → request deletion.
 *
 * Runs against the real API and the isolated development database.
 * The test user is synthetic and ends the run with a deletion
 * request (DELETION_PENDING), like a real user would.
 */

const OUTBOX_DIR = path.join(process.cwd(), 'uploads', 'outbox');
const PASSWORD = 'TestPassword123456';
const NEW_PASSWORD = 'ChangedPassword123456';

function testEmail(): string {
  return `playwright-e2e-${Date.now()}@borrowbox.local`;
}

interface OutboxEmail {
  to: string;
  subject: string;
  text: string;
}

/** Poll the local outbox for an email to this address and return its link. */
async function outboxLink(to: string, kind: 'verify-email' | 'reset-password'): Promise<string> {
  const pattern = new RegExp(`http://localhost:5173/${kind}\\?token=[A-Za-z0-9]+`);
  for (let attempt = 0; attempt < 20; attempt++) {
    const files = await readdir(OUTBOX_DIR).catch(() => [] as string[]);
    const emails: OutboxEmail[] = [];
    for (const file of files) {
      if (!file.endsWith('.json')) continue;
      try {
        emails.push(JSON.parse(await readFile(path.join(OUTBOX_DIR, file), 'utf8')) as OutboxEmail);
      } catch {
        continue;
      }
    }
    const match = emails
      .filter((email) => email.to === to)
      .map((email) => pattern.exec(email.text)?.[0])
      .find((url) => url !== undefined);
    if (match !== undefined) return match;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`no ${kind} email found in the outbox for ${to}`);
}

test('auth journey: register, verify, profile, password change, deletion request', async ({
  page,
}) => {
  // The full journey makes five login attempts, which is the whole
  // per-IP login rate limit (5 per 15 minutes). It runs on desktop
  // only; the mobile project runs the shorter register-to-profile
  // journey in auth-mobile.spec.ts, which logs in zero times.
  test.skip(test.info().project.name !== 'chromium', 'full journey runs on desktop only');
  const email = testEmail();
  await page.goto('/register');

  // Register through the real form.
  await page.getByLabel('Display name').fill('Playwright User');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password (at least 12 characters)').fill(PASSWORD);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Create account' }).click();

  // Registration auto-logs in and lands on the profile page.
  await expect(page.getByRole('heading', { name: 'Your profile' })).toBeVisible();
  await expect(page.getByText(email)).toBeVisible();
  await expect(page.getByText('Email: not verified')).toBeVisible();

  // Verify via the link the local mail provider wrote to the outbox.
  const verifyUrl = await outboxLink(email, 'verify-email');
  await page.goto(verifyUrl);
  await expect(page.getByText('Your email has been verified.')).toBeVisible();
  // The verify page links to log in; the session is still live, so
  // that lands back on the profile page.
  await page.locator('#main').getByRole('link', { name: 'Log in' }).click();
  await expect(page.getByText('Email: verified')).toBeVisible();

  // Edit the profile and see the change persist after a reload.
  await page.getByLabel('Display name').fill('Playwright Renamed');
  await page.getByLabel('Short bio').fill('I lend books and tools.');
  await page.getByRole('button', { name: 'Save profile' }).click();
  await expect(page.getByText('Your profile has been saved.')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Display name')).toHaveValue('Playwright Renamed');

  // Log out, then a wrong password shows the generic error.
  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page.getByRole('link', { name: 'Log in' })).toBeVisible();
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill('WrongPassword123456');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByText('Invalid email or password.')).toBeVisible();

  // Log in with the right password.
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('heading', { name: 'Your profile' })).toBeVisible();

  // Change the password; the old one must stop working.
  await page.getByRole('link', { name: 'Change password' }).click();
  await page.getByLabel('Current password').fill(PASSWORD);
  await page.getByLabel('New password (at least 12 characters)').fill(NEW_PASSWORD);
  await page.getByRole('button', { name: 'Change password' }).click();
  await expect(page.getByText('Your password has been changed.')).toBeVisible();
  await page.getByRole('button', { name: 'Log out' }).click();
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByText('Invalid email or password.')).toBeVisible();
  await page.getByLabel('Password', { exact: true }).fill(NEW_PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('heading', { name: 'Your profile' })).toBeVisible();

  // Request account deletion; the account logs out and can no longer log in.
  await page.getByRole('link', { name: 'Request account deletion' }).click();
  await page.getByLabel('Confirm with your password').fill(NEW_PASSWORD);
  await page.getByLabel('Reason (optional)').fill('Playwright test account.');
  await page.getByRole('button', { name: 'Request deletion' }).click();
  // A successful request logs the user out everywhere, so the page
  // navigates to log in; there is no success screen to show.
  await expect(page.getByRole('heading', { name: 'Log in' })).toBeVisible();
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(NEW_PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByText('Invalid email or password.')).toBeVisible();
});
