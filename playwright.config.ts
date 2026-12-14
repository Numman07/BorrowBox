import { defineConfig, devices } from '@playwright/test';
import { resolveTestDatabaseUrl } from './apps/api/test/db/test-database-url';

// Correction (review D2): the browser run uses the disposable
// test database, never the development database. The URL is
// resolved and validated here (exactly borrowbox_test on
// localhost) and put in the environment, so the API server the
// run starts, every spec's PrismaClient and the global setup all
// connect to the same database. A spec's `dotenv.config` call
// never overrides an already-set variable.
const TEST_DATABASE_URL = resolveTestDatabaseUrl();
process.env.TEST_DATABASE_URL = TEST_DATABASE_URL;
process.env.DATABASE_URL = TEST_DATABASE_URL;

/**
 * Browser end-to-end tests (Phase 3+).
 *
 * The API and the web app run from their production builds
 * against the disposable test database (see global-setup.ts,
 * which prepares it through the shared guarded setup:
 * validate, verify, migrate, seed, verify fixture). Run via
 * `npm run test:e2e`, which builds first; no migration runs
 * outside the guarded setup.
 */
export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: false,
  forbidOnly: true,
  retries: 0,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'on-first-retry',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    {
      name: 'mobile',
      use: { ...devices['Pixel 7'] },
    },
  ],
  webServer: [
    {
      command: 'node apps/api/dist/main.js',
      url: 'http://localhost:3000/api/v1/health/live',
      // Never reuse a server: a stale process from an earlier run
      // would serve an old build and silently invalidate the test.
      reuseExistingServer: false,
      timeout: 60 * 1000,
      // The browser journey reads the verification link from the
      // local outbox, so the API runs with the local mail provider
      // for this test even though the shared .env disables mail.
      env: { EMAIL_PROVIDER: 'local', DATABASE_URL: TEST_DATABASE_URL },
    },
    {
      command: 'npm run preview --workspace=@borrowbox/web',
      url: 'http://localhost:5173',
      reuseExistingServer: false,
      timeout: 60 * 1000,
    },
  ],
});
