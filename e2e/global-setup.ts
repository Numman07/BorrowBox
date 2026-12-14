import { prepareTestDatabase } from '../apps/api/test/test-db-setup';

/**
 * Playwright global setup (follow-up §3).
 *
 * The browser run prepares the disposable test database
 * through the shared guarded preparation before any model read
 * or cleanup: the URL is resolved and validated (exactly
 * `borrowbox_test` on localhost), the connected database is
 * verified, migrations are deployed, the seed runs twice and
 * the demo fixture is verified by its stable identifiers (3
 * demo users, their 12 listings, 11 bookings). A fresh, empty
 * test database therefore works — migration happens before
 * anything reads a table.
 *
 * Nothing is deleted here. The previous setup removed every
 * `@borrowbox.local` user except the three demo accounts,
 * which also deleted unrelated accounts that merely shared
 * the domain. Browser specs create run-owned users (unique
 * timestamped addresses) and never depend on wiping shared
 * rows; unrelated history is preserved.
 *
 * The config sets DATABASE_URL/TEST_DATABASE_URL to the same
 * resolved URL, so the API server the run starts and every
 * spec's PrismaClient connect to this database.
 */
export default async function globalSetup(): Promise<void> {
  await prepareTestDatabase();
}
