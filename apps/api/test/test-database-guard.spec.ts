/**
 * Unit tests for the disposable-test-database guard
 * (assertDisposableTestDatabase in auth-test-utils.ts).
 *
 * Correction (review C): API e2e specs must run against exactly
 * `borrowbox_test` and cleanup must refuse any other database.
 * These tests use a mocked Prisma client — no database is
 * touched — and prove the guard refuses the development, shadow
 * and production database names before any write or delete.
 */
import { assertDisposableTestDatabase } from './auth-test-utils';

function fakePrisma(database: string): {
  $queryRaw: () => Promise<{ current_database: string }[]>;
} {
  return {
    $queryRaw: () => Promise.resolve([{ current_database: database }]),
  };
}

describe('assertDisposableTestDatabase', () => {
  it('accepts the disposable test database', async () => {
    await expect(
      assertDisposableTestDatabase(fakePrisma('borrowbox_test') as never),
    ).resolves.toBeUndefined();
  });

  it.each(['borrowbox', 'borrowbox_shadow', 'borrowbox_prod', 'postgres'])(
    'refuses the "%s" database',
    async (database) => {
      await expect(assertDisposableTestDatabase(fakePrisma(database) as never)).rejects.toThrow(
        /refusing to run API e2e tests against database/,
      );
    },
  );

  it('names the offending database in the refusal', async () => {
    await expect(assertDisposableTestDatabase(fakePrisma('borrowbox') as never)).rejects.toThrow(
      /"borrowbox"/,
    );
  });
});
