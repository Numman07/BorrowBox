/**
 * Before deploying migrations, verify that the old rows needing
 * reconciliation are absent. Run with writers paused after taking
 * a verified backup. This check performs no data changes.
 *
 * Uses the pg driver directly (not the generated Prisma client)
 * so it also works on a fresh checkout before `prisma generate`.
 */
import { existsSync } from 'node:fs';
import pg from 'pg';

if (!process.env.DATABASE_URL && existsSync('.env')) process.loadEnvFile('.env');
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
try {
  const { rows: tables } = await pool.query(
    `SELECT to_regclass('platform_setting_history') IS NOT NULL AS history,
            to_regclass('email_change_requests') IS NOT NULL AS mail`,
  );
  if (tables[0].history) {
    const { rows } = await pool.query(
      `SELECT EXISTS (
         SELECT 1 FROM platform_setting_history
         GROUP BY "key", "version" HAVING count(*) > 1
       ) AS conflict`,
    );
    if (rows[0].conflict) {
      console.error('Upgrade stopped. Preserve and reconcile duplicate settings revisions first.');
      process.exitCode = 1;
    }
  }
  if (tables[0].mail) {
    const { rows } = await pool.query(
      `SELECT EXISTS (
         SELECT 1 FROM email_change_requests WHERE status = 'PENDING'
         GROUP BY user_id HAVING count(*) > 1
       ) AS conflict`,
    );
    if (rows[0].conflict) {
      console.error('Upgrade stopped. Reconcile multiple pending email changes per user first.');
      process.exitCode = 1;
    }
  }
} catch {
  console.error('Cannot check existing data. Check the connection and access.');
  process.exitCode = 1;
} finally {
  await pool.end();
}
