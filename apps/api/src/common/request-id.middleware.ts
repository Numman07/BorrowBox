import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

/**
 * Request IDs (blueprint §11.6): every request gets a UUID that is
 * returned in the `X-Request-Id` response header and included in
 * error responses, so a client report can be traced to a server log
 * line without ever exposing internals.
 */
export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const requestId = randomUUID();
  (req as Request & { requestId: string }).requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  next();
}

/** The request-scoped ID attached by {@link requestIdMiddleware}. */
export function getRequestId(req: Request): string | undefined {
  return (req as Request & { requestId?: string }).requestId;
}
