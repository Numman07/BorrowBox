/** Jest config for the database integration suite (test/db/*). */
module.exports = {
  rootDir: '.',
  testEnvironment: 'node',
  roots: ['<rootDir>/test/db'],
  testMatch: ['**/*.spec.ts'],
  transform: {
    '^.+\\.(t|j)s$': 'ts-jest',
  },
  // Applies migrations to the isolated borrowbox_test database before
  // the suite runs. Never touches the development database.
  globalSetup: '<rootDir>/test/db-global-setup.ts',
  // Database tests share one database and truncate between tests, so
  // they must run serially.
  maxWorkers: 1,
  testTimeout: 30000,
};
