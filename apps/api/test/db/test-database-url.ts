/**
 * Shared test-database URL resolver. Single source of truth for the
 * Jest globalSetup (which migrates the test database) and the
 * database test utils (which connect to it and truncate it).
 *
 * Safety rules (Phase 2 review, section 1):
 * - The resolved URL must name exactly `borrowbox_test`. Anything
 *   else — the development database, the shadow database, a
 *   production database, a blank or malformed value — is refused
 *   BEFORE any migration or cleanup runs.
 * - The host must be local (localhost / 127.0.0.1 / ::1). A test
 *   suite must never reach a remote database.
 * - The password is never included in an error message: messages
 *   name the source and the rule violated, never the value.
 * - CI is the one case where DATABASE_URL intentionally points at
 *   the test database. Deriving from it is allowed because the
 *   result is still exactly borrowbox_test on localhost.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const TEST_DATABASE_NAME = 'borrowbox_test';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);
const ALLOWED_PROTOCOLS = new Set(['postgres:', 'postgresql:']);

/** Reads one key from the monorepo root .env (injectable for tests). */
export type DotEnvReader = (key: string) => string | undefined;

export function readRootEnvValue(key: string): string | undefined {
  // test-database-url.ts lives in apps/api/test/db/ — the root .env
  // is four levels up.
  const envPath = join(__dirname, '..', '..', '..', '..', '.env');
  let content: string;
  try {
    content = readFileSync(envPath, 'utf8');
  } catch {
    return undefined;
  }
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.startsWith(`${key}=`)) {
      return trimmed.slice(key.length + 1).trim();
    }
  }
  return undefined;
}

function fail(message: string): never {
  throw new Error(`test-database-url: ${message}`);
}

/**
 * Validates a candidate test URL. The database name must be exactly
 * borrowbox_test (exact equality, not a substring match), the host
 * must be local, and the URL must carry a user.
 */
function parseAndValidate(raw: string, source: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    fail(`${source} is not a valid URL`);
  }
  if (!ALLOWED_PROTOCOLS.has(url.protocol)) {
    fail(`${source} must use the postgres:// or postgresql:// protocol`);
  }
  if (!LOCAL_HOSTS.has(url.hostname.toLowerCase())) {
    fail(`${source} must point at a local database host (localhost, 127.0.0.1 or ::1)`);
  }
  if (url.username === '') {
    fail(`${source} must include a database user`);
  }
  const database = url.pathname.replace(/^\//, '');
  if (database !== TEST_DATABASE_NAME) {
    fail(`${source} must name the ${TEST_DATABASE_NAME} database`);
  }
  return url.toString();
}

/**
 * Resolves the test database URL, in priority order:
 * 1. TEST_DATABASE_URL from the process environment (explicit wins).
 * 2. TEST_DATABASE_URL from the root .env.
 * 3. Derived from DATABASE_URL (process environment, else root
 *    .env) by replacing the database name with borrowbox_test.
 * Every candidate is validated; anything invalid throws before the
 * caller can migrate or truncate.
 */
export function resolveTestDatabaseUrl(
  env: NodeJS.ProcessEnv = process.env,
  readDotEnv: DotEnvReader = readRootEnvValue,
): string {
  const explicit = env.TEST_DATABASE_URL;
  if (explicit !== undefined) {
    if (explicit.trim() === '') {
      fail('TEST_DATABASE_URL is set but blank');
    }
    return parseAndValidate(explicit, 'TEST_DATABASE_URL');
  }
  const fromDotEnv = readDotEnv('TEST_DATABASE_URL');
  if (fromDotEnv !== undefined) {
    if (fromDotEnv.trim() === '') {
      fail('TEST_DATABASE_URL in the root .env is blank');
    }
    return parseAndValidate(fromDotEnv, 'TEST_DATABASE_URL in the root .env');
  }
  const base = env.DATABASE_URL ?? readDotEnv('DATABASE_URL');
  if (base === undefined || base.trim() === '') {
    fail('no TEST_DATABASE_URL and no DATABASE_URL found (process environment or root .env)');
  }
  let derived: string;
  try {
    const url = new URL(base);
    url.pathname = `/${TEST_DATABASE_NAME}`;
    derived = url.toString();
  } catch {
    fail('DATABASE_URL is not a valid URL');
  }
  return parseAndValidate(derived, 'DATABASE_URL (derived test URL)');
}
