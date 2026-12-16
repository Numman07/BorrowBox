/**
 * Before deploying migrations, verify that the old rows needing
 * reconciliation are absent. Run with writers paused after taking
 * a verified backup. This check performs no data changes.
 */
import { existsSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';

if (!process.env.DATABASE_URL && existsSync('.env')) process.loadEnvFile('.env');
const db = new PrismaClient();
try {
  const [tables] = await db.$queryRaw`
    SELECT to_regclass('platform_setting_history') IS NOT NULL AS history,
           to_regclass('email_change_requests') IS NOT NULL AS mail
  `;
  if (tables.history) {
    const [row] = await db.$queryRaw`
      SELECT EXISTS (
        SELECT 1 FROM platform_setting_history
        GROUP BY "key", "version" HAVING count(*) > 1
      ) AS conflict
    `;
    if (row.conflict) {
      console.error('Upgrade stopped. Preserve and reconcile duplicate settings revisions first.');
      process.exitCode = 1;
    }
  }
  if (tables.mail) {
    const [row] = await db.$queryRaw`
      SELECT EXISTS (
        SELECT 1 FROM email_change_requests WHERE status = 'PENDING'
        GROUP BY user_id HAVING count(*) > 1
      ) AS conflict
    `;
    if (row.conflict) {
      console.error('Upgrade stopped. Reconcile multiple pending email changes per user first.');
      process.exitCode = 1;
    }
  }
} catch {
  console.error(
    'Cannot check existing data. Check the connection, access and generated Prisma client.',
  );
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
