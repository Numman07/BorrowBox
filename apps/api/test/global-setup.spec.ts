/**
 * The Jest globalSetup must refuse invalid test targets BEFORE it
 * invokes the migration command. The child_process execSync is
 * mocked, so a migration can never actually run in this test: if
 * the setup called it, the mock would record the call.
 *
 * Follow-up §3: the setup is async now (the connected database
 * is verified before migrating), so refusals are promise
 * rejections. The assertions are unchanged: every unsafe
 * target throws and the migration command is never invoked.
 */
import { execSync } from 'node:child_process';

jest.mock('node:child_process', () => {
  // Spread the real module: the shared setup imports
  // @prisma/client, whose platform detection uses
  // child_process internals. Only execSync is replaced, so a
  // migration command can never actually run here.
  const actual: Record<string, unknown> = jest.requireActual('node:child_process');
  return { ...actual, execSync: jest.fn() };
});

import globalSetup from './db-global-setup';

describe('globalSetup', () => {
  const mockedExecSync = execSync as unknown as jest.Mock;
  const originalTestUrl = process.env.TEST_DATABASE_URL;
  const originalDatabaseUrl = process.env.DATABASE_URL;

  afterEach(() => {
    jest.clearAllMocks();
    if (originalTestUrl === undefined) {
      delete process.env.TEST_DATABASE_URL;
    } else {
      process.env.TEST_DATABASE_URL = originalTestUrl;
    }
    if (originalDatabaseUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = originalDatabaseUrl;
    }
  });

  it('refuses the development database without running a migration', async () => {
    process.env.TEST_DATABASE_URL = 'postgresql://borrowbox:secret@127.0.0.1:5432/borrowbox';
    await expect(globalSetup()).rejects.toThrow('test-database-url');
    expect(mockedExecSync).not.toHaveBeenCalled();
  });

  it('refuses the shadow database without running a migration', async () => {
    process.env.TEST_DATABASE_URL = 'postgresql://borrowbox:secret@127.0.0.1:5432/borrowbox_shadow';
    await expect(globalSetup()).rejects.toThrow('test-database-url');
    expect(mockedExecSync).not.toHaveBeenCalled();
  });

  it('refuses a remote host without running a migration', async () => {
    process.env.TEST_DATABASE_URL =
      'postgresql://borrowbox:secret@db.example.com:5432/borrowbox_test';
    await expect(globalSetup()).rejects.toThrow('test-database-url');
    expect(mockedExecSync).not.toHaveBeenCalled();
  });

  it('refuses a blank TEST_DATABASE_URL without running a migration', async () => {
    process.env.TEST_DATABASE_URL = '';
    await expect(globalSetup()).rejects.toThrow('test-database-url');
    expect(mockedExecSync).not.toHaveBeenCalled();
  });
});
