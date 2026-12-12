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
  transform: {
    '^.+\\.tsx?$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.json' }],
  },
  moduleFileExtensions: ['ts', 'js', 'json'],
  collectCoverageFrom: ['src/**/*.ts'],
  coverageDirectory: '<rootDir>/coverage',
  testTimeout: 15000,
};
