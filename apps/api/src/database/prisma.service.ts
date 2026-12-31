import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';
import type { Env } from '../config/env.validation';

/**
 * The single PrismaClient for the API (blueprint §9/§10).
 *
 * Connection lifecycle:
 * - Connects at startup, but never fails app boot when the database
 *   is down: /health/live must stay up and /health/ready must report
 *   503, so a failed first connect is logged and swallowed.
 * - Disconnects on module destroy; main.ts enables shutdown hooks,
 *   so SIGTERM/SIGINT drain the pool cleanly.
 *
 * Timeouts (preserved from the Phase 1 raw-pg health check):
 * - The pg adapter gets a 2s connection timeout so a dead
 *   database fails fast instead of hanging a request.
 * - The readiness probe adds its own 3s ceiling (see HealthService).
 *
 * Migrations run as a separate, privileged step (prisma migrate) and
 * never through this runtime client. The runtime application account
 * needs no superuser or CREATEDB privilege — it only needs to own the
 * database it connects to. See docs/database/migrations.md.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  /** Upper bound for the first connection attempt at startup. */
  private static readonly CONNECT_TIMEOUT_MS = 4000;

  constructor(config: ConfigService<Env, true>) {
    super({
      adapter: new PrismaPg({
        connectionString: PrismaService.stripPrismaParams(
          config.get('DATABASE_URL', { infer: true }),
        ),
        connectionTimeoutMillis: 2000,
      }),
      // No Prisma logging: Prisma's raw warn/error output embeds
      // connection details (host, port, user), so it is disabled
      // entirely. Failures are reported by the service's own static
      // log messages and by the health endpoint, never by Prisma's
      // raw error text.
      log: [],
    });
  }

  async onModuleInit(): Promise<void> {
    try {
      await PrismaService.withTimeout(this.$connect(), PrismaService.CONNECT_TIMEOUT_MS);
    } catch {
      this.logger.warn('Database connection failed at startup; readiness will report unavailable');
    }
  }

  async onModuleDestroy(): Promise<void> {
    // Shutdown must never throw: if the database is down (or a
    // connection attempt is still stuck in the engine), a failed
    // disconnect must not break app teardown or SIGTERM handling.
    try {
      await PrismaService.withTimeout(this.$disconnect(), 3000);
    } catch {
      this.logger.warn('Database disconnect timed out at shutdown');
    }
  }

  /**
   * Removes Prisma-6-era connection-string parameters
   * (connection_timeout, pool_timeout, connection_limit) that the
   * pg driver does not understand, so an older DATABASE_URL keeps
   * working after the Prisma 7 upgrade. Everything else in the
   * URL is passed through untouched.
   */
  private static stripPrismaParams(rawUrl: string): string {
    const url = new URL(rawUrl);
    for (const param of ['connection_timeout', 'pool_timeout', 'connection_limit']) {
      url.searchParams.delete(param);
    }
    return url.toString();
  }

  private static async withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    try {
      const timeout = new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('connection attempt timed out')), ms);
        timer.unref();
      });
      return await Promise.race([promise, timeout]);
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  }
}
