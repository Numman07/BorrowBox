import { createHash, createHmac, randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { createPrismaClient } from '../apps/api/src/database/prisma-client';
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';
import { projectContext } from './context';

dotenv.config({ path: '.env' });
const prisma = createPrismaClient(process.env.DATABASE_URL ?? '');
const PASSWORD = 'TestPassword123456';

function totp(secretBase32: string): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const char of secretBase32.replace(/=+$/, '')) {
    bits += alphabet.indexOf(char).toString(2).padStart(5, '0');
  }
  const bytes = Buffer.from(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const hash = createHmac('sha1', bytes).update(counter).digest();
  const offset = hash[hash.length - 1] & 0xf;
  const code =
    ((hash[offset] & 0x7f) << 24) |
    ((hash[offset + 1] & 0xff) << 16) |
    ((hash[offset + 2] & 0xff) << 8) |
    (hash[offset + 3] & 0xff);
  return String(code % 1000000).padStart(6, '0');
}

/** Actual browser MFA enrollment (review R2): seeded moderator
 * enrolls in the profile UI and confirms with a real TOTP. */
test('moderator enrolls MFA through the profile UI', async ({ browser }) => {
  test.skip(!process.env.MFA_ENCRYPTION_KEY, 'MFA_ENCRYPTION_KEY not set in this environment');
  const stamp = randomBytes(4).toString('hex');
  const user = await prisma.user.create({
    data: {
      email: `mfa-journey-${stamp}@borrowbox.local`,
      passwordHash: await bcrypt.hash(PASSWORD, 12),
      displayName: 'MFA Journey',
      role: 'MODERATOR',
      status: 'ACTIVE',
      emailVerifiedAt: new Date(),
      profile: { create: {} },
    },
  });
  const sessionToken = randomBytes(32).toString('hex');
  const csrfToken = randomBytes(32).toString('hex');
  const sha = (v: string) => createHash('sha256').update(v).digest('hex');
  await prisma.session.create({
    data: {
      userId: user.id,
      tokenHash: sha(sessionToken),
      csrfTokenHash: sha(csrfToken),
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    },
  });
  const context = await projectContext(browser);
  await context.addCookies([
    {
      name: 'borrowbox_session',
      value: sessionToken,
      domain: 'localhost',
      path: '/',
      httpOnly: true,
    },
    { name: 'borrowbox_csrf', value: csrfToken, domain: 'localhost', path: '/' },
  ]);
  const page = await context.newPage();
  await page.goto('/profile');
  await page.getByLabel('Password for MFA setup').fill(PASSWORD);
  await page.getByRole('button', { name: 'Set up MFA' }).click();
  const secretText = await page.locator('code').first().textContent();
  const secret = (secretText ?? '').trim();
  expect(secret.length).toBeGreaterThan(10);
  await page.getByLabel('Code from your authenticator app').fill(totp(secret));
  await page.getByRole('button', { name: 'Confirm MFA' }).click();
  await expect(page.getByText(/MFA is on/).first()).toBeVisible();
  await expect(page.getByLabel('Recovery codes')).toBeVisible();
  await context.close();
  await prisma.user.delete({ where: { id: user.id } }).catch(() => undefined);
});
