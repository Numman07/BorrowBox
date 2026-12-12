/**
 * The Jest globalSetup must refuse invalid test targets BEFORE it
 * invokes the migration command. The child_process execSync is
 * mocked, so a migration can never actually run in this test: if
 * the setup called it, the mock would record the call.
 */
import { execSync } from 'node:child_process';

jest.mock('node:child_process', () => ({ execSync: jest.fn() }));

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

  it('refuses the development database without running a migration', () => {
    process.env.TEST_DATABASE_URL = 'postgresql://borrowbox:secret@127.0.0.1:5432/borrowbox';
    expect(() => globalSetup()).toThrow('test-database-url');
    expect(mockedExecSync).not.toHaveBeenCalled();
  });

  it('refuses the shadow database without running a migration', () => {
    process.env.TEST_DATABASE_URL = 'postgresql://borrowbox:secret@127.0.0.1:5432/borrowbox_shadow';
    expect(() => globalSetup()).toThrow('test-database-url');
    expect(mockedExecSync).not.toHaveBeenCalled();
  });

  it('refuses a remote host without running a migration', () => {
    process.env.TEST_DATABASE_URL =
      'postgresql://borrowbox:secret@db.example.com:5432/borrowbox_test';
    expect(() => globalSetup()).toThrow('test-database-url');
    expect(mockedExecSync).not.toHaveBeenCalled();
  });

  it('refuses a blank TEST_DATABASE_URL without running a migration', () => {
    process.env.TEST_DATABASE_URL = '';
    expect(() => globalSetup()).toThrow('test-database-url');
    expect(mockedExecSync).not.toHaveBeenCalled();
  });
});
