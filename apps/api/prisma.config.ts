import dotenv from 'dotenv';
import { defineConfig } from 'prisma/config';

// Prisma 7 no longer loads .env automatically and no longer reads
// connection URLs from schema.prisma. The monorepo keeps one .env
// at the repository root; load it here for keys the environment
// has not already set (CI and hosted platforms set real env vars,
// which always win because dotenv does not overwrite them).
dotenv.config({ path: ['.env', '../.env', '../../.env'], quiet: true });

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'node --import tsx prisma/seed.ts',
  },
  datasource: {
    // Empty string only so `prisma generate`/`validate` can run
    // before a database is configured; migrate commands fail
    // clearly against an empty URL instead of guessing a target.
    url: process.env.DATABASE_URL ?? '',
    shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL,
  },
});
