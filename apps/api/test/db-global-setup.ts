/**
 * Jest globalSetup for the database integration suite.
 *
 * Applies the Prisma migrations to the isolated `borrowbox_test`
 * database before any database test runs. The test database itself
 * must already exist (created once by a superuser — see
 * docs/database/migrations.md); this setup never creates or drops
 * databases and never touches the development database.
 *
 * The shared test-URL resolver (./db/test-database-url.ts) refuses
 * any non-test target before the migration command runs, so a
 * misconfigured TEST_DATABASE_URL can never migrate the wrong
 * database.
 *
 * TypeScript (not plain JS): the file uses ESM imports, which keeps
 * the no-require-imports lint rule satisfied.
 */
import { execSync } from 'node:child_process';
import { join } from 'node:path';
import { resolveTestDatabaseUrl } from './db/test-database-url';

export function runMigrateDeploy(testUrl: string): void {
  const prismaBin = join(__dirname, '..', '..', '..', 'node_modules', '.bin', 'prisma');
  const schema = join(__dirname, '..', 'prisma', 'schema.prisma');
  execSync(`"${prismaBin}" migrate deploy --schema "${schema}"`, {
    stdio: 'inherit',
    env: { ...process.env, DATABASE_URL: testUrl },
  });
}

export default function globalSetup(): void {
  const testUrl = resolveTestDatabaseUrl();
  runMigrateDeploy(testUrl);
}
