import { Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { getRequestId } from './request-id.middleware';

/**
 * Structured access log (blueprint §18): one line per request
 * with requestId, method, path, status and duration, so a
 * client report (which carries the requestId) can be traced
 * to the exact request. Only the path is logged — never the
 * query string, headers, cookies or body, which can carry
 * tokens and personal data.
 */
export function accessLogMiddleware(req: Request, res: Response, next: NextFunction): void {
  const logger = new Logger('Access');
  const startedAt = process.hrtime.bigint();
  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    logger.log(
      JSON.stringify({
        requestId: getRequestId(req) ?? null,
        method: req.method,
        path: req.path,
        status: res.statusCode,
        durationMs: Math.round(durationMs * 10) / 10,
      }),
    );
  });
  next();
}
