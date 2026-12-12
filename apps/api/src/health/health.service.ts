import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Pool } from 'pg';
import type { Env } from '../config/env.validation';

/**
 * Minimal database liveness check for the readiness endpoint.
 * Uses a single pooled `pg` connection and `SELECT 1` with bounded
 * timeouts on every layer: connection (connectionTimeoutMillis),
 * server-side statement and client-side read (statement_timeout and
 * query_timeout), plus a 3s ceiling in this method so a hung probe can
 * never hang the HTTP request. No Prisma yet — the Prisma schema and
 * migrations arrive in Phase 2; this check proves the PostgreSQL
 * server itself is reachable with the configured DATABASE_URL.
 *
 * Logging rule: readiness failures are logged as a static message only.
 * Database error text can contain connection details, so it is never
 * written to logs. The pool error handler logs the error code only.
 */
@Injectable()
export class HealthService implements OnModuleDestroy {
  private readonly logger = new Logger(HealthService.name);
  private readonly pool: Pool;

  /** Hard ceiling for one readiness probe, in milliseconds. */
  private static readonly PROBE_TIMEOUT_MS = 3000;

  /** Per-layer PostgreSQL timeouts, in milliseconds. */
  private static readonly PG_TIMEOUT_MS = 2000;

  constructor(config: ConfigService<Env, true>) {
    this.pool = new Pool({
      connectionString: config.get('DATABASE_URL', { infer: true }),
      max: 2,
      connectionTimeoutMillis: HealthService.PG_TIMEOUT_MS,
      statement_timeout: HealthService.PG_TIMEOUT_MS,
      query_timeout: HealthService.PG_TIMEOUT_MS,
    });
    this.pool.on('error', (err) => {
      const maybeCode: unknown = (err as { code?: unknown }).code;
      const code = typeof maybeCode === 'string' ? maybeCode : 'unknown';
      this.logger.error(`PostgreSQL pool error (code: ${code})`);
    });
  }

  async checkDatabase(): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    try {
      const probe = this.pool
        .query({ text: 'SELECT 1', values: [], rowMode: 'array' })
        .then(() => true)
        .catch(() => false);
      const timeout = new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), HealthService.PROBE_TIMEOUT_MS);
        timer.unref();
      });
      const ok = await Promise.race([probe, timeout]);
      if (!ok) {
        this.logger.warn('Database readiness check failed');
      }
      return ok;
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
