/**
 * CI test-database setup.
 *
 * Creates the restricted least-privilege role and the test databases
 * used by the GitHub Actions workflow — the tests never run as the
 * PostgreSQL superuser.
 *
 * Environment:
 *   CI_BOOTSTRAP_DATABASE_URL — superuser connection (postgres service)
 *   CI_TEST_USER              — restricted role to create (borrowbox_ci)
 *   CI_TEST_PASSWORD          — its password (test-only, ephemeral CI)
 *   CI_TEST_DATABASE          — test database (borrowbox_test)
 *   CI_TEST_SHADOW_DATABASE   — shadow database for `migrate dev`
 *
 * Run after `npm ci`, before `migrate deploy`. Uses the pg driver
 * directly; no generated Prisma client is needed for this setup.
 * Idempotent: safe to run twice against the same server.
 */
import pg from 'pg';

function required(name) {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new Error(`ci-setup-test-db: missing required env var ${name}`);
  }
  return value;
}

function assertSafeIdentifier(value, name) {
  if (!/^[a-z_][a-z0-9_]*$/.test(value)) {
    throw new Error(`ci-setup-test-db: ${name} is not a safe identifier: ${value}`);
  }
}

const bootstrapUrl = required('CI_BOOTSTRAP_DATABASE_URL');
const testUser = required('CI_TEST_USER');
const testPassword = required('CI_TEST_PASSWORD');
const testDatabase = required('CI_TEST_DATABASE');
const testShadowDatabase = required('CI_TEST_SHADOW_DATABASE');

assertSafeIdentifier(testUser, 'CI_TEST_USER');
assertSafeIdentifier(testDatabase, 'CI_TEST_DATABASE');
assertSafeIdentifier(testShadowDatabase, 'CI_TEST_SHADOW_DATABASE');

// Escape a literal for embedding in SQL: single quotes are doubled.
const literal = (value) => `'${value.replace(/'/g, "''")}'`;

const client = new pg.Client({ connectionString: bootstrapUrl });
await client.connect();
const prisma = {
  $executeRawUnsafe: (sql) => client.query(sql),
  $queryRawUnsafe: async (sql) => (await client.query(sql)).rows,
  $disconnect: () => client.end(),
};

try {
  await prisma.$executeRawUnsafe(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${testUser}') THEN
        CREATE ROLE "${testUser}" WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
          PASSWORD ${literal(testPassword)};
      END IF;
    END
    $$;
  `);
  for (const db of [testDatabase, testShadowDatabase]) {
    const exists = await prisma.$queryRawUnsafe(
      `SELECT 1 AS "exists" FROM pg_database WHERE datname = '${db}'`,
    );
    if (exists.length === 0) {
      await prisma.$executeRawUnsafe(`CREATE DATABASE "${db}" OWNER "${testUser}";`);
    }
    // One statement per call: Prisma rejects multi-statement raw
    // queries (P2010 / SQLSTATE 42601 on the combined form).
    await prisma.$executeRawUnsafe(`REVOKE CONNECT ON DATABASE "${db}" FROM PUBLIC;`);
    await prisma.$executeRawUnsafe(`GRANT CONNECT ON DATABASE "${db}" TO "${testUser}";`);
  }
  await prisma.$executeRawUnsafe(`REVOKE CONNECT ON DATABASE postgres FROM "${testUser}";`);
  await prisma.$executeRawUnsafe(`REVOKE CONNECT ON DATABASE template1 FROM "${testUser}";`);
  const roles = await prisma.$queryRawUnsafe(
    `SELECT rolname, rolsuper, rolcreatedb, rolcreaterole, rolcanlogin
     FROM pg_roles WHERE rolname = '${testUser}'`,
  );
  console.log('Restricted CI role ready:', JSON.stringify(roles));
} finally {
  await prisma.$disconnect();
}
