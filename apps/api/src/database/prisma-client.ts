import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';

/**
 * The one place that constructs a PrismaClient (Prisma 7 requires
 * a driver adapter; the client itself is generated into
 * src/generated/prisma by `npm run prisma:generate`).
 *
 * No Prisma logging anywhere: Prisma's raw warn/error output can
 * embed connection details (host, port, user), so it is disabled
 * entirely. Failures are reported by callers' own static log
 * messages, never by Prisma's raw error text.
 */
export function createPrismaClient(databaseUrl: string): PrismaClient {
  return new PrismaClient({
    adapter: new PrismaPg({
      connectionString: databaseUrl,
      // Match the old connection_timeout=2s behaviour: a dead
      // database must fail fast so /health/ready can report 503
      // instead of hanging. Pool size stays at the pg default.
      connectionTimeoutMillis: 2000,
    }),
    log: [],
  });
}

export { PrismaClient };
export { Prisma } from '../generated/prisma/client';
