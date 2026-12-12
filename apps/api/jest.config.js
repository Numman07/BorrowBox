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
  moduleFileExtensions: ['ts', 'js', 'json'],
  collectCoverageFrom: ['src/**/*.ts'],
  coverageDirectory: '<rootDir>/coverage',
  testTimeout: 15000,
};
