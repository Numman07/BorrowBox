import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { MulterError } from 'multer';
import { getRequestId } from './request-id.middleware';

/**
 * Error response shape (blueprint §11.6):
 *   { statusCode, code, message, details?, requestId }
 *
 * Rules enforced here:
 * - Validation errors carry field-level `details` (built by the
 *   ValidationPipe's exception factory in main.ts).
 * - Auth errors use generic messages (no user-enumeration oracle).
 * - A 500 never exposes a stack trace, SQL error, environment
 *   variable or internal path — only a generic message and the
 *   request ID. The real error is logged server-side.
 */
export interface ApiErrorBody {
  statusCode: number;
  code: string;
  message: string;
  details?: Array<{ field: string; message: string }>;
  requestId?: string;
}

const DEFAULT_CODES: Record<number, string> = {
  [HttpStatus.BAD_REQUEST]: 'BAD_REQUEST',
  [HttpStatus.UNAUTHORIZED]: 'UNAUTHORIZED',
  [HttpStatus.FORBIDDEN]: 'FORBIDDEN',
  [HttpStatus.NOT_FOUND]: 'NOT_FOUND',
  [HttpStatus.CONFLICT]: 'CONFLICT',
  [HttpStatus.UNPROCESSABLE_ENTITY]: 'VALIDATION_ERROR',
  [HttpStatus.TOO_MANY_REQUESTS]: 'RATE_LIMITED',
  // NestJS 11's multer interceptor turns a LIMIT_FILE_SIZE error
  // into a PayloadTooLargeException (413) before it reaches this
  // filter, so the 413 code is mapped here (the MulterError branch
  // below covers a raw MulterError reaching the filter directly).
  [HttpStatus.PAYLOAD_TOO_LARGE]: 'FILE_TOO_LARGE',
  [HttpStatus.INTERNAL_SERVER_ERROR]: 'INTERNAL_ERROR',
};

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();
    const requestId = getRequestId(request);

    // Multer upload errors are not HttpExceptions: map them to the
    // blueprint's status codes (413 for a file that is too large).
    if (exception instanceof MulterError) {
      const isTooLarge = exception.code === 'LIMIT_FILE_SIZE';
      const status = isTooLarge ? HttpStatus.PAYLOAD_TOO_LARGE : HttpStatus.BAD_REQUEST;
      response.status(status).json({
        statusCode: status,
        code: isTooLarge ? 'FILE_TOO_LARGE' : 'BAD_REQUEST',
        message: isTooLarge ? 'Uploaded file is too large.' : 'Invalid upload.',
        ...(requestId ? { requestId } : {}),
      });
      return;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === 'object' && body !== null && 'code' in body) {
        const structured = body as Partial<ApiErrorBody> & { message?: string | string[] };
        const message =
          typeof structured.message === 'string'
            ? structured.message
            : 'Request failed. Please try again.';
        response.status(status).json({
          statusCode: status,
          code: structured.code ?? DEFAULT_CODES[status] ?? 'ERROR',
          message,
          ...(structured.details ? { details: structured.details } : {}),
          ...(requestId ? { requestId } : {}),
        });
        return;
      }
      const message =
        typeof body === 'string'
          ? body
          : (exception.message ?? 'Request failed. Please try again.');
      response.status(status).json({
        statusCode: status,
        code: DEFAULT_CODES[status] ?? 'ERROR',
        message,
        ...(requestId ? { requestId } : {}),
      });
      return;
    }

    // Malformed identifiers (e.g. a non-UUID id in the path) make
    // Prisma throw a validation error; that is a client error,
    // not a server fault. Map it to a clean 404 so probing with
    // garbage ids reveals nothing and never looks like a crash.
    if (
      exception instanceof Error &&
      (exception.name === 'PrismaClientValidationError' ||
        /invalid input syntax for type uuid|Inconsistent column data/i.test(exception.message))
    ) {
      response.status(HttpStatus.NOT_FOUND).json({
        statusCode: HttpStatus.NOT_FOUND,
        code: 'NOT_FOUND',
        message: 'Not found.',
        ...(requestId ? { requestId } : {}),
      });
      return;
    }

    // Unknown error: log it, return a generic 500. Never leak it.
    this.logger.error(
      `Unhandled error${requestId ? ` [${requestId}]` : ''}: ${
        exception instanceof Error ? exception.message : String(exception)
      }`,
    );
    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      code: 'INTERNAL_ERROR',
      message: 'Something went wrong. Please try again later.',
      ...(requestId ? { requestId } : {}),
    });
  }
}
