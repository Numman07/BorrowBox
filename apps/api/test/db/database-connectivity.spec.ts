/**
 * Database connectivity and schema correctness.
 * Runs against the isolated borrowbox_test database (see db-test-utils).
 */
import type { PrismaClient } from '../../src/generated/prisma/client';
import { createTestPrisma, getTestDatabaseUrl } from './db-test-utils';

describe('Database connectivity', () => {
  let prisma: PrismaClient;

  beforeAll(() => {
    prisma = createTestPrisma();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('connects as the application user and answers SELECT 1', async () => {
    const rows = await prisma.$queryRaw<Array<{ one: number; user: string; db: string }>>`
      SELECT 1 AS "one", current_user AS "user", current_database() AS "db"`;
    expect(rows).toHaveLength(1);
    expect(rows[0].one).toBe(1);
    // The expected user comes from the configured test URL, not a
    // hardcoded name: the local role is borrowbox, the CI role is
    // borrowbox_ci, and both must pass this test.
    expect(rows[0].user).toBe(new URL(getTestDatabaseUrl()).username);
    expect(rows[0].db).toBe('borrowbox_test');
  });

  it('connects as a restricted least-privilege role', async () => {
    const rows = await prisma.$queryRaw<
      Array<{
        rolsuper: boolean;
        rolcreatedb: boolean;
        rolcreaterole: boolean;
        rolcanlogin: boolean;
      }>
    >`
      SELECT rolsuper, rolcreatedb, rolcreaterole, rolcanlogin
      FROM pg_roles WHERE rolname = current_user`;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({
      rolsuper: false,
      rolcreatedb: false,
      rolcreaterole: false,
      rolcanlogin: true,
    });
  });

  it('uses the test database URL, never the development database', () => {
    const url = new URL(getTestDatabaseUrl());
    expect(url.pathname).toBe('/borrowbox_test');
    // The test URL may use localhost or 127.0.0.1 (both are local);
    // a remote host must never appear here.
    expect(['localhost', '127.0.0.1', '::1']).toContain(url.hostname);
  });

  it('has all 18 blueprint entities plus auth, saved items, user blocks and Phase 11-14 tables', async () => {
    const rows = await prisma.$queryRaw<Array<{ name: string }>>`
      SELECT tablename AS "name" FROM pg_tables
      WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
      ORDER BY tablename`;
    expect(rows.map((r) => r.name).sort()).toEqual([
      'account_deletion_requests',
      'analytics_events',
      'attachments',
      'audit_logs',
      'availability_blocks',
      'booking_events',
      'bookings',
      'categories',
      'conversations',
      'disputes',
      'email_change_requests',
      'email_verification_tokens',
      'file_cleanup_tasks',
      'handovers',
      'idempotency_records',
      'identity_verifications',
      'known_devices',
      'listing_images',
      'listings',
      'messages',
      'mfa_credentials',
      'mfa_recovery_codes',
      'notification_preferences',
      'notifications',
      'password_reset_tokens',
      'platform_setting_history',
      'platform_settings',
      'reports',
      'return_records',
      'reviews',
      'saved_items',
      'sessions',
      'support_messages',
      'support_tickets',
      'user_blocks',
      'user_profiles',
      'users',
    ]);
  });

  it('has the citext and btree_gist extensions installed', async () => {
    const rows = await prisma.$queryRaw<Array<{ extname: string }>>`
      SELECT extname FROM pg_extension
      WHERE extname IN ('citext', 'btree_gist') ORDER BY extname`;
    expect(rows.map((r) => r.extname)).toEqual(['btree_gist', 'citext']);
  });

  it('has the init migration recorded as applied', async () => {
    const rows = await prisma.$queryRaw<
      Array<{ migration_name: string; finished_at: Date | null }>
    >`
      SELECT migration_name, finished_at FROM _prisma_migrations
      WHERE migration_name LIKE '%_init'`;
    expect(rows).toHaveLength(1);
    expect(rows[0].finished_at).not.toBeNull();
  });

  it('stores timestamps as timestamptz', async () => {
    const rows = await prisma.$queryRaw<Array<{ data_type: string }>>`
      SELECT data_type FROM information_schema.columns
      WHERE table_name = 'bookings' AND column_name = 'start_at'`;
    expect(rows).toHaveLength(1);
    expect(rows[0].data_type).toBe('timestamp with time zone');
  });
});
