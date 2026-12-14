/**
 * Jest globalSetup for the database integration suite.
 *
 * Applies the Prisma migrations to the isolated `borrowbox_test`
 * database before any database test runs, through the shared
 * guarded preparation (test-db-setup.ts): the URL is resolved
 * and validated, the connected database is verified on the
 * intended connection, and only then does the migration
 * subprocess run with the validated URL passed explicitly. The
 * test database itself must already exist (created once by a
 * superuser — see docs/database/migrations.md); this setup
 * never creates or drops databases and never touches the
 * development database.
 *
 * No seed runs here: the database suite manages its own
 * fixtures and truncates between tests.
 */
import { ensureTestRunId, migrateTestDatabase } from './test-db-setup';

export default async function globalSetup(): Promise<void> {
  ensureTestRunId();
  await migrateTestDatabase();
}
