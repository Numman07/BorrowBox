import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ConfigService } from '@nestjs/config';
import { DisabledMailProvider } from './disabled-mail.provider';
import { InMemoryMailProvider } from './in-memory-mail.provider';
import { LocalMailProvider } from './local-mail.provider';
import type { Env } from '../config/env.validation';

/**
 * Mail providers (blueprint §5.1, §5.6): the local outbox writes
 * one JSON file per email, the disabled provider is a no-op, and
 * the in-memory provider captures emails for tests. Sending must
 * never throw for a missing provider.
 */
describe('Mail providers', () => {
  describe('LocalMailProvider', () => {
    let dir: string;
    let provider: LocalMailProvider;

    beforeEach(async () => {
      dir = await mkdtemp(join(tmpdir(), 'borrowbox-outbox-'));
      const config = {
        get: (key: string) => (key === 'MAIL_OUTBOX_DIR' ? dir : undefined),
      } as unknown as ConfigService<Env, true>;
      provider = new LocalMailProvider(config);
    });

    afterEach(async () => {
      await rm(dir, { recursive: true, force: true });
    });

    it('writes a verification email as JSON with the verify URL', async () => {
      await provider.sendVerificationEmail({
        to: 'ayesha@borrowbox.local',
        displayName: 'Ayesha',
        verifyUrl: 'http://localhost:5173/verify-email?token=abc123',
      });
      const files = await readdir(dir);
      expect(files).toHaveLength(1);
      const parsed = JSON.parse(await readFile(join(dir, files[0]), 'utf8')) as {
        to: string;
        subject: string;
        text: string;
      };
      expect(parsed.to).toBe('ayesha@borrowbox.local');
      expect(parsed.subject).toBe('Verify your BorrowBox email');
      expect(parsed.text).toContain('http://localhost:5173/verify-email?token=abc123');
      expect(parsed.text).toContain('24 hours');
    });

    it('writes a password-reset email as JSON with the reset URL', async () => {
      await provider.sendPasswordResetEmail({
        to: 'tanvir@borrowbox.local',
        displayName: 'Tanvir',
        resetUrl: 'http://localhost:5173/reset-password?token=def456',
      });
      const files = await readdir(dir);
      expect(files).toHaveLength(1);
      const parsed = JSON.parse(await readFile(join(dir, files[0]), 'utf8')) as {
        subject: string;
        text: string;
      };
      expect(parsed.subject).toBe('Reset your BorrowBox password');
      expect(parsed.text).toContain('http://localhost:5173/reset-password?token=def456');
      expect(parsed.text).toContain('1 hour');
    });

    it('uses a random filename per email', async () => {
      await provider.sendVerificationEmail({
        to: 'a@borrowbox.local',
        displayName: 'A',
        verifyUrl: 'http://localhost:5173/verify-email?token=1',
      });
      await provider.sendVerificationEmail({
        to: 'b@borrowbox.local',
        displayName: 'B',
        verifyUrl: 'http://localhost:5173/verify-email?token=2',
      });
      const files = await readdir(dir);
      expect(files).toHaveLength(2);
      expect(files[0]).not.toBe(files[1]);
    });
  });

  describe('DisabledMailProvider', () => {
    it('is a no-op that never throws', async () => {
      const provider = new DisabledMailProvider();
      await expect(
        provider.sendVerificationEmail({
          to: 'a@borrowbox.local',
          displayName: 'A',
          verifyUrl: 'http://localhost:5173/verify-email?token=1',
        }),
      ).resolves.toBeUndefined();
      await expect(
        provider.sendPasswordResetEmail({
          to: 'a@borrowbox.local',
          displayName: 'A',
          resetUrl: 'http://localhost:5173/reset-password?token=1',
        }),
      ).resolves.toBeUndefined();
    });
  });

  describe('InMemoryMailProvider', () => {
    it('captures emails and clears them', async () => {
      const provider = new InMemoryMailProvider();
      await provider.sendVerificationEmail({
        to: 'a@borrowbox.local',
        displayName: 'A',
        verifyUrl: 'http://localhost:5173/verify-email?token=1',
      });
      await provider.sendPasswordResetEmail({
        to: 'a@borrowbox.local',
        displayName: 'A',
        resetUrl: 'http://localhost:5173/reset-password?token=2',
      });
      expect(provider.verificationEmails).toHaveLength(1);
      expect(provider.verificationEmails[0].verifyUrl).toContain('token=1');
      expect(provider.passwordResetEmails).toHaveLength(1);
      expect(provider.passwordResetEmails[0].resetUrl).toContain('token=2');
      provider.clear();
      expect(provider.verificationEmails).toHaveLength(0);
      expect(provider.passwordResetEmails).toHaveLength(0);
    });
  });
});
