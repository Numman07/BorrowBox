/**
 * Unit tests for the shared test-database URL resolver
 * (./db/test-database-url.ts).
 *
 * Pure function tests — no database is touched, and no migration or
 * cleanup is invoked. They prove the resolver refuses every
 * non-test target before any destructive step can run, and that the
 * refusal never leaks the password from the URL.
 */
import { resolveTestDatabaseUrl } from './db/test-database-url';

const noDotEnv = (): undefined => undefined;
const dotEnvTestUrl = (key: string): string | undefined =>
  key === 'TEST_DATABASE_URL'
    ? 'postgresql://borrowbox:secret@127.0.0.1:5432/borrowbox_test'
    : undefined;

describe('resolveTestDatabaseUrl', () => {
  it('accepts an explicit TEST_DATABASE_URL naming borrowbox_test', () => {
    const url = resolveTestDatabaseUrl(
      { TEST_DATABASE_URL: 'postgresql://borrowbox:secret@127.0.0.1:5432/borrowbox_test' },
      noDotEnv,
    );
    expect(new URL(url).pathname).toBe('/borrowbox_test');
    expect(new URL(url).username).toBe('borrowbox');
  });

  it('accepts TEST_DATABASE_URL from the root .env when the process has none', () => {
    const url = resolveTestDatabaseUrl({}, dotEnvTestUrl);
    expect(new URL(url).pathname).toBe('/borrowbox_test');
  });

  it('derives borrowbox_test from a development DATABASE_URL', () => {
    const url = resolveTestDatabaseUrl(
      { DATABASE_URL: 'postgresql://borrowbox:secret@127.0.0.1:5432/borrowbox' },
      noDotEnv,
    );
    expect(new URL(url).pathname).toBe('/borrowbox_test');
  });

  it('keeps DATABASE_URL unchanged when it already names borrowbox_test (CI)', () => {
    const url = resolveTestDatabaseUrl(
      { DATABASE_URL: 'postgresql://borrowbox_ci:secret@127.0.0.1:5432/borrowbox_test' },
      noDotEnv,
    );
    expect(new URL(url).username).toBe('borrowbox_ci');
    expect(new URL(url).pathname).toBe('/borrowbox_test');
  });

  it.each([
    ['a blank TEST_DATABASE_URL', { TEST_DATABASE_URL: '' }],
    [
      'the development database',
      { TEST_DATABASE_URL: 'postgresql://borrowbox:secret@127.0.0.1:5432/borrowbox' },
    ],
    [
      'the shadow database',
      { TEST_DATABASE_URL: 'postgresql://borrowbox:secret@127.0.0.1:5432/borrowbox_shadow' },
    ],
    [
      'another database',
      { TEST_DATABASE_URL: 'postgresql://borrowbox:secret@127.0.0.1:5432/borrowbox_prod' },
    ],
    [
      'a substring trap (borrowbox_test_evil)',
      { TEST_DATABASE_URL: 'postgresql://borrowbox:secret@127.0.0.1:5432/borrowbox_test_evil' },
    ],
    [
      'a remote host',
      { TEST_DATABASE_URL: 'postgresql://borrowbox:secret@db.example.com:5432/borrowbox_test' },
    ],
    ['a malformed URL', { TEST_DATABASE_URL: 'not-a-url' }],
    [
      'a non-PostgreSQL protocol',
      { TEST_DATABASE_URL: 'mysql://borrowbox:secret@127.0.0.1:5432/borrowbox_test' },
    ],
    ['a URL without a user', { TEST_DATABASE_URL: 'postgresql://127.0.0.1:5432/borrowbox_test' }],
  ])('refuses %s', (_label, env) => {
    expect(() => resolveTestDatabaseUrl(env, noDotEnv)).toThrow('test-database-url');
  });

  it('refuses when no URL is configured anywhere', () => {
    expect(() => resolveTestDatabaseUrl({}, noDotEnv)).toThrow('test-database-url');
  });

  it('refuses a malformed DATABASE_URL instead of deriving from it', () => {
    expect(() => resolveTestDatabaseUrl({ DATABASE_URL: 'not-a-url' }, noDotEnv)).toThrow(
      'test-database-url',
    );
  });

  it('refuses a remote DATABASE_URL instead of deriving a test URL from it', () => {
    expect(() =>
      resolveTestDatabaseUrl(
        { DATABASE_URL: 'postgresql://borrowbox:secret@db.example.com:5432/borrowbox' },
        noDotEnv,
      ),
    ).toThrow('test-database-url');
  });

  it('never includes the password in a refusal message', () => {
    let message = '';
    try {
      resolveTestDatabaseUrl(
        {
          TEST_DATABASE_URL: 'postgresql://borrowbox:supersecretpassword@127.0.0.1:5432/borrowbox',
        },
        noDotEnv,
      );
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('test-database-url');
    expect(message).not.toContain('supersecretpassword');
  });
});
