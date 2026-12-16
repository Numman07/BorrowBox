/**
 * Jest setup file: runs before any test file is imported.
 *
 * Correction (review C): API e2e specs must boot against the
 * disposable test database (`borrowbox_test`), never the
 * development database. The AppModule's ConfigModule.forRoot
 * merge runs at import time — when auth-test-utils imports
 * AppModule — so setting DATABASE_URL inside createAuthTestApp
 * is too late: the file's value has already won. Setting it
 * here, before any test file loads, is the only point where
 * process.env still wins the merge.
 *
 * The URL is resolved and validated by the shared resolver
 * (exactly borrowbox_test on localhost); anything else throws
 * before a single test runs.
 */
import { resolveTestDatabaseUrl } from './db/test-database-url';

process.env.DATABASE_URL = resolveTestDatabaseUrl();

// Phase 11 MFA tests need a key: fixed synthetic test key
// (32 zero bytes, base64). Never used outside tests.
process.env.MFA_ENCRYPTION_KEY ??= Buffer.alloc(32).toString('base64');
