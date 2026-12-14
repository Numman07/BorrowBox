import { defineConfig, devices } from '@playwright/test';

/**
 * Browser end-to-end tests (Phase 3+).
 *
 * The API and the web app run from their production builds against
 * the development database (the root .env DATABASE_URL). Run via
 * `npm run test:e2e`, which migrates and builds first.
 */
export default defineConfig({
  testDir: './e2e',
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
      env: { EMAIL_PROVIDER: 'local' },
    },
    {
      command: 'npm run preview --workspace=@borrowbox/web',
      url: 'http://localhost:5173',
      reuseExistingServer: false,
      timeout: 60 * 1000,
    },
  ],
});
