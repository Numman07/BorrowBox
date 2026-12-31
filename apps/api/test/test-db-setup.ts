/**
 * Shared guarded test-database preparation (follow-up §3).
 *
 * Every test entry point — the API Jest suite, the database
 * Jest suite and the Playwright browser suite — prepares the
 * disposable test database through here, before any write:
 *
 * 1. The test URL is resolved and validated by the shared
 *    resolver (exactly `borrowbox_test` on a local host). An
 *    unsafe target is refused before a subprocess runs or a
 *    row is touched.
 * 2. A connection is opened to that URL and the connected
 *    database name is verified on the intended connection
 *    (`SELECT current_database()`) before any cleanup or
 *    migration.
 * 3. Migrations are deployed with the validated URL passed
 *    explicitly in the child environment — never inherited
 *    from a `.env` that might name the development database.
 * 4. For the API and browser suites the seed runs twice (the
 *    same preparation the gates script used to do by hand) and
 *    the demo fixture is verified by its stable identifiers:
 *    the three demo users, their 12 listings and the 11
 *    bookings on those listings. Unrelated rows are preserved;
 *    total counts are never the check.
 *
 * The seed is invoked directly with node, not through
 * `prisma db seed`: the Prisma CLI reloads the root `.env` for
 * the child process and the file's development DATABASE_URL
 * would win over the validated test URL.
 *
 * Dependencies are injectable so the refusal paths are unit
 * tested with mocks (test-db-setup.spec.ts): an unsafe target
 * must throw before the migration or seed command is invoked.
 */
import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { createPrismaClient } from '../src/database/prisma-client';
import { resolveTestDatabaseUrl, TEST_DATABASE_NAME } from './db/test-database-url';

export const DEMO_EMAILS = [
  'ayesha.demo@borrowbox.local',
  'tanvir.demo@borrowbox.local',
  'nusrat.demo@borrowbox.local',
];

/** The slice of a database connection the preparation needs. */
export interface TestDatabaseConnection {
  currentDatabase(): Promise<string | undefined>;
  demoFixtureCounts(): Promise<{ users: number; listings: number; bookings: number }>;
  disconnect(): Promise<void>;
}

export interface PrepareTestDatabaseDeps {
  resolveUrl?: () => string;
  connect?: (url: string) => TestDatabaseConnection;
  runMigrate?: (url: string) => void;
  runSeed?: (url: string) => void;
}

const ROOT = join(__dirname, '..', '..', '..');
const PRISMA_CONFIG = join(__dirname, '..', 'prisma.config.ts');
const PRISMA_BIN = join(ROOT, 'node_modules', '.bin', 'prisma');
const SEED_PATH = join(__dirname, '..', 'prisma', 'seed.ts');

function defaultConnect(url: string): TestDatabaseConnection {
  const prisma = createPrismaClient(url);
  return {
    async currentDatabase(): Promise<string | undefined> {
      const rows = await prisma.$queryRaw<
        Array<{ current_database: string }>
      >`SELECT current_database()`;
      return rows[0]?.current_database;
    },
    async demoFixtureCounts(): Promise<{ users: number; listings: number; bookings: number }> {
      const demoUserIds = (
        await prisma.user.findMany({
          where: { email: { in: DEMO_EMAILS } },
          select: { id: true },
        })
      ).map((user) => user.id);
      const seededListingIds = (
        await prisma.listing.findMany({
          where: { ownerId: { in: demoUserIds } },
          select: { id: true },
        })
      ).map((listing) => listing.id);
      const bookings = await prisma.booking.count({
        where: { listingId: { in: seededListingIds } },
      });
      return { users: demoUserIds.length, listings: seededListingIds.length, bookings };
    },
    async disconnect(): Promise<void> {
      await prisma.$disconnect();
    },
  };
}

function defaultRunMigrate(url: string): void {
  execSync(`"${PRISMA_BIN}" migrate deploy --config "${PRISMA_CONFIG}"`, {
    stdio: 'inherit',
    cwd: ROOT,
    env: { ...process.env, DATABASE_URL: url },
  });
}

function defaultRunSeed(url: string): void {
  execSync(`node --import tsx "${SEED_PATH}"`, {
    stdio: 'inherit',
    cwd: ROOT,
    env: { ...process.env, NODE_ENV: 'test', DATABASE_URL: url },
  });
}

/**
 * Resolve, validate and verify the connected database. Throws
 * before any subprocess or write when the target is unsafe.
 * The caller owns disconnecting the returned connection.
 */
async function openVerifiedTestDatabase(
  deps: PrepareTestDatabaseDeps,
): Promise<{ url: string; connection: TestDatabaseConnection }> {
  const resolveUrl = deps.resolveUrl ?? resolveTestDatabaseUrl;
  const connect = deps.connect ?? defaultConnect;
  const url = resolveUrl();
  const connection = connect(url);
  try {
    const name = await connection.currentDatabase();
    if (name !== TEST_DATABASE_NAME) {
      throw new Error(
        `test-db-setup: refusing to prepare database "${name ?? 'unknown'}": ` +
          `expected the disposable test database "${TEST_DATABASE_NAME}"`,
      );
    }
  } catch (error) {
    await connection.disconnect().catch(() => undefined);
    throw error;
  }
  return { url, connection };
}

/**
 * Migrate the validated test database (database suite: its
 * tests manage their own fixtures and truncate between tests,
 * so no seed is run here).
 */
export async function migrateTestDatabase(deps: PrepareTestDatabaseDeps = {}): Promise<string> {
  const { url, connection } = await openVerifiedTestDatabase(deps);
  try {
    (deps.runMigrate ?? defaultRunMigrate)(url);
    return url;
  } finally {
    await connection.disconnect();
  }
}

/**
 * Migrate and seed the validated test database and verify the
 * demo fixture exists (API and browser suites). Safe on a
 * fresh, empty test database: migration runs before any model
 * read, so a missing table can never fail the setup.
 */
export async function prepareTestDatabase(deps: PrepareTestDatabaseDeps = {}): Promise<string> {
  const { url, connection } = await openVerifiedTestDatabase(deps);
  try {
    (deps.runMigrate ?? defaultRunMigrate)(url);
    const runSeed = deps.runSeed ?? defaultRunSeed;
    runSeed(url);
    runSeed(url);
    const counts = await connection.demoFixtureCounts();
    if (counts.users !== 3 || counts.listings !== 12 || counts.bookings !== 11) {
      throw new Error(
        `test-db-setup: demo fixture is incomplete after seeding: ` +
          `users=${counts.users} listings=${counts.listings} bookings=${counts.bookings} ` +
          `(expected 3/12/11)`,
      );
    }
    return url;
  } finally {
    await connection.disconnect();
  }
}

// -- Run-owned test identifiers -------------------------------------
//
// Cleanup must only ever remove rows the current run created.
// Each run gets one identifier, carried in the environment so
// Jest workers and Playwright workers (forked after global
// setup / config load) share it. Test emails embed it:
// `<prefix><runId>-<uuid>@borrowbox.local`, and cleanup filters
// on exactly that run-scoped prefix. Unrelated accounts —
// including other `@borrowbox.local` addresses and leftovers
// from earlier runs — are preserved.

export const TEST_RUN_ID_ENV = 'BORROWBOX_TEST_RUN_ID';

/** Generate a fresh run identifier and store it in the
 * environment. Called once by each suite's global setup. */
export function ensureTestRunId(): string {
  const runId = randomUUID().slice(0, 8);
  process.env[TEST_RUN_ID_ENV] = runId;
  return runId;
}

/** The current run's identifier. Falls back to generating one
 * (and storing it) so ad-hoc single-spec runs stay run-scoped. */
export function testRunId(): string {
  const existing = process.env[TEST_RUN_ID_ENV];
  if (existing !== undefined && existing !== '') return existing;
  return ensureTestRunId();
}

/** The email prefix that identifies rows owned by this run for
 * a suite prefix, e.g. `listings-e2e-<runId>-`. */
export function runScopedPrefix(prefix: string): string {
  return `${prefix}${testRunId()}-`;
}
