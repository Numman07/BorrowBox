import { test, expect } from '@playwright/test';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Short mobile journey (360px): register → verify email via the
 * local outbox → edit profile → log out.
 *
 * The full auth journey in auth.spec.ts makes five login attempts,
 * which is the whole per-IP login rate limit (5 per 15 minutes),
 * so this spec logs in zero times: registration auto-logs in, and
 * verification keeps the session. It proves the same pages render
 * and work at mobile width.
 */

const OUTBOX_DIR = path.join(process.cwd(), 'uploads', 'outbox');
const PASSWORD = 'TestPassword123456';

function testEmail(): string {
  return `playwright-mobile-${Date.now()}@borrowbox.local`;
}

interface OutboxEmail {
  to: string;
  subject: string;
  text: string;
}

async function outboxLink(to: string): Promise<string> {
  const pattern = /http:\/\/localhost:5173\/verify-email\?token=[A-Za-z0-9]+/;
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
  throw new Error(`no verification email found in the outbox for ${to}`);
}

test('mobile journey: register, verify, edit profile, log out', async ({ page }) => {
  test.skip(
    test.info().project.name !== 'mobile',
    'mobile journey runs on the mobile project only',
  );
  const email = testEmail();
  await page.goto('/register');

  await page.getByLabel('Display name').fill('Mobile User');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password (at least 8 characters)').fill(PASSWORD);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Create account' }).click();

  await expect(page.getByRole('heading', { name: 'Your profile' })).toBeVisible();
  await expect(page.getByText(email)).toBeVisible();
  await expect(page.getByText('Email: not verified')).toBeVisible();

  const verifyUrl = await outboxLink(email);
  await page.goto(verifyUrl);
  await expect(page.getByText('Your email has been verified.')).toBeVisible();
  await page.getByRole('link', { name: 'Log in' }).click();
  await expect(page.getByText('Email: verified')).toBeVisible();

  await page.getByLabel('Display name').fill('Mobile Renamed');
  await page.getByLabel('Short bio').fill('Mobile lender.');
  await page.getByRole('button', { name: 'Save profile' }).click();
  await expect(page.getByText('Your profile has been saved.')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Display name')).toHaveValue('Mobile Renamed');

  // The page must not overflow horizontally at mobile width.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);

  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page.getByRole('banner').getByRole('link', { name: 'Log in' })).toBeVisible();
});
