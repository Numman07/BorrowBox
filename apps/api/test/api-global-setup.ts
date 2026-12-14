/**
 * Jest globalSetup for the API suite (follow-up §3).
 *
 * Prepares the disposable test database before the first suite
 * runs: guarded URL resolution, connected-database
 * verification, migration deploy and the demo seed, all through
 * the shared preparation in test-db-setup.ts. A fresh, empty
 * `borrowbox_test` therefore works with a plain `npm test` —
 * no manual migration or seeding, and the development database
 * is never touched.
 *
 * Also mints the run identifier that scopes every test email
 * and cleanup in this run (see test-db-setup.ts).
 */
import { ensureTestRunId, prepareTestDatabase } from './test-db-setup';

export default async function globalSetup(): Promise<void> {
  ensureTestRunId();
  await prepareTestDatabase();
}
