/** Jest configuration for the BorrowBox API (Phase 1).
 * Covers unit specs next to source (src/**\/*.spec.ts) and end-to-end
 * specs in test/ (*.e2e-spec.ts) that boot the real Nest application
 * and exercise HTTP endpoints with Supertest.
 */
module.exports = {
  rootDir: '.',
  testEnvironment: 'node',
  roots: ['<rootDir>/src', '<rootDir>/test'],
  testMatch: ['**/*.spec.ts', '**/*.e2e-spec.ts'],
  // Database integration tests live in test/db/ and have their own
  // config (jest.db.config.js): they need an isolated database,
  // migration setup and serial execution.
  testPathIgnorePatterns: ['<rootDir>/test/db/', '<rootDir>/node_modules/'],
  transform: {
    '^.+\\.tsx?$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.json' }],
  },
  // Runs before any test file is imported: routes the API e2e
  // app at the disposable test database (correction C — see
  // test/setup-test-env.ts). Unit specs do not connect, so the
  // assignment is harmless for them.
  setupFiles: ['<rootDir>/test/setup-test-env.ts'],
  // Follow-up §3: guarded preparation of the test database
  // (validate, verify connected database, migrate, seed)
  // before the first suite, so `npm test` works on a fresh,
  // empty borrowbox_test with no manual steps.
  globalSetup: '<rootDir>/test/api-global-setup.ts',
  moduleFileExtensions: ['ts', 'js', 'json'],
  collectCoverageFrom: ['src/**/*.ts'],
  coverageDirectory: '<rootDir>/coverage',
  testTimeout: 15000,
};
