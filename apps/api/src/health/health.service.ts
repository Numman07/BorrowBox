import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';

/**
 * Readiness check for the /health/ready endpoint.
 *
 * The probe runs through the application's PrismaService — there is
 * no second connection pool. It is bounded by a 3s ceiling, so a hung
 * database returns 503 within seconds instead of hanging the request.
 * Prisma's own connection timeouts (2s connect, 3s pool — set in
 * PrismaService) bound the layers below that.
 *
 * Logging rule: readiness failures are logged as a static message
 * only. Database error text can contain connection details, so it is
 * never written to logs.
 */
@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  /** Hard ceiling for one readiness probe, in milliseconds. */
  private static readonly PROBE_TIMEOUT_MS = 3000;

  constructor(private readonly prisma: PrismaService) {}

  async checkDatabase(): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    try {
      const probe = this.prisma.$queryRaw`SELECT 1`.then(() => true).catch(() => false);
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
}
