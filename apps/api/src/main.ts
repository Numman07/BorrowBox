import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { Logger, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule, type ComponentsObject } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';
import type { Env } from './config/env.validation';
import { HttpExceptionFilter } from './common/http-exception.filter';
import { requestIdMiddleware } from './common/request-id.middleware';
import { validationExceptionFactory } from './common/validation-exception.factory';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  const logger = new Logger('Bootstrap');
  const config = app.get(ConfigService<Env, true>);

  const webOrigin = config.get('WEB_ORIGIN', { infer: true });
  const port = config.get('PORT', { infer: true });

  app.setGlobalPrefix('api/v1');
  app.enableCors({ origin: webOrigin, credentials: true });
  app.enableShutdownHooks();

  // Security headers (blueprint §12.5). CSP is disabled for the API:
  // it serves no HTML, and a default CSP would block the web app
  // (a different origin) from loading avatars served here.
  // Helmet's default Cross-Origin-Resource-Policy is
  // `same-origin`, which makes the browser refuse to load
  // API-served images (<img> for listing photos and avatars)
  // from the web app on its own origin (different port).
  // `cross-origin` is correct here: the images are
  // public-by-design, and owner-only images are still protected
  // by the session cookie — SameSite=Lax cookies are not sent
  // on cross-site subresource requests, so another site cannot
  // embed an owner's private image.
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );
  app.use(cookieParser());
  app.use(requestIdMiddleware);
  app.useGlobalFilters(new HttpExceptionFilter());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      exceptionFactory: validationExceptionFactory,
    }),
  );

  // OpenAPI/Swagger (blueprint §23, §26). Served at /api/docs —
  // outside the /api/v1 prefix. Auth is a server-side session:
  // the browser sends the `borrowbox_session` HttpOnly cookie
  // plus `borrowbox_csrf` and an `x-csrf-token` header on every
  // state-changing request. The docs are a reference only; the
  // session cookie is HttpOnly, so "Try it out" from the docs
  // page cannot log in — use the web UI or a scripted client.
  const swaggerConfig = new DocumentBuilder()
    .setTitle('BorrowBox API')
    .setDescription(
      'Community item-lending marketplace. Owners list items, borrowers request date ranges, owners approve/reject, handover and return are recorded, then reviews follow. All endpoints live under /api/v1. Responses use the shared error shape { statusCode, code, message, requestId }.',
    )
    .setVersion('0.1.0')
    .addCookieAuth('borrowbox_session', {
      type: 'apiKey',
      in: 'cookie',
      name: 'borrowbox_session',
      description: 'Server-side session cookie (HttpOnly).',
    })
    .addCookieAuth('borrowbox_csrf', {
      type: 'apiKey',
      in: 'cookie',
      name: 'borrowbox_csrf',
      description: 'CSRF cookie; state-changing requests also send the x-csrf-token header.',
    })
    .addTag('Health', 'Liveness and readiness probes')
    .addTag('Auth', 'Registration, login, sessions, verification, password reset, profile')
    .addTag('Users', 'Public profiles and own-profile settings')
    .addTag('Listings', 'Create, search, publish, pause, archive, images, availability')
    .addTag('Bookings', 'Request, approve, reject, cancel, handover, return, expiry')
    .addTag('Reviews', 'Reviews on completed bookings')
    .addTag('Reports', 'Reports and private evidence uploads')
    .addTag('Messages', 'Booking-scoped messages')
    .addTag('Notifications', 'In-app notifications')
    .addTag('Saved items', 'Save and unsave listings')
    .addTag('Admin', 'Moderation, disputes, users, categories, audit logs')
    .build();
  const swaggerDocument = SwaggerModule.createDocument(app, swaggerConfig);

  // Correction (review E): registering the cookie schemes alone
  // does not say which routes require them. Post-process the
  // document: every operation except the explicitly public ones
  // declares both cookies as required, and every non-GET
  // operation documents the x-csrf-token header. Public here
  // means "no session required" (health, the auth entry points,
  // public reads); the auth entry points still need a CSRF
  // cookie, which the docs description notes. The list is
  // fail-closed: a route missing from it is documented as
  // protected.
  const PUBLIC_OPERATIONS = new Set([
    'GET /api/v1/health/live',
    'GET /api/v1/health/ready',
    'POST /api/v1/auth/register',
    'POST /api/v1/auth/login',
    'POST /api/v1/auth/forgot-password',
    'POST /api/v1/auth/reset-password',
    'POST /api/v1/auth/verify-email',
    'GET /api/v1/categories',
    'GET /api/v1/listings',
    'GET /api/v1/listings/{slug}',
    'GET /api/v1/listings/{slug}/images/{imageId}',
    'GET /api/v1/listings/{id}/availability',
    'GET /api/v1/users/{id}/public',
    'GET /api/v1/users/{id}/avatar',
    'GET /api/v1/users/{id}/reviews',
  ]);
  const CSRF_HEADER = {
    name: 'x-csrf-token',
    in: 'header',
    required: true,
    description:
      'CSRF token matching the borrowbox_csrf cookie. Required on every state-changing request.',
    schema: { type: 'string' },
  };
  for (const [path, pathItem] of Object.entries(swaggerDocument.paths ?? {})) {
    for (const [method, operation] of Object.entries(pathItem as Record<string, unknown>)) {
      if (typeof operation !== 'object' || operation === null) continue;
      const op = operation as Record<string, unknown>;
      const isPublic = PUBLIC_OPERATIONS.has(`${method.toUpperCase()} ${path}`);
      if (!isPublic) {
        op.security = [{ borrowbox_session: [], borrowbox_csrf: [] }];
      }
      if (method.toUpperCase() !== 'get') {
        const parameters = (op.parameters as unknown[] | undefined) ?? [];
        if (!parameters.some((p) => (p as Record<string, unknown>).name === 'x-csrf-token')) {
          op.parameters = [...parameters, CSRF_HEADER];
        }
      }
      // Standard error responses (shared shape { statusCode,
      // code, message, requestId }). Public operations cannot
      // return 401/403; mutations can also return 409.
      const responses = (op.responses as Record<string, unknown> | undefined) ?? {};
      const error = (description: string): Record<string, unknown> => ({
        description,
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
      });
      if (responses['400'] === undefined) responses['400'] = error('Validation failed.');
      if (!isPublic) {
        if (responses['401'] === undefined) responses['401'] = error('Not authenticated.');
        if (responses['403'] === undefined) responses['403'] = error('Forbidden.');
      }
      if (responses['404'] === undefined) responses['404'] = error('Not found.');
      if (method.toUpperCase() !== 'get' && responses['409'] === undefined) {
        responses['409'] = error('Conflict with the current state.');
      }
      op.responses = responses;
    }
  }
  // Shared error shape, referenced by the standard responses
  // above. The runtime error filter always returns this shape.
  const components: ComponentsObject = swaggerDocument.components ?? {};
  const schemas: Record<string, unknown> = { ...(components.schemas ?? {}) };
  schemas.ErrorResponse = {
    type: 'object',
    required: ['statusCode', 'code', 'message', 'requestId'],
    properties: {
      statusCode: { type: 'integer', example: 400 },
      code: { type: 'string', example: 'VALIDATION_ERROR' },
      message: { type: 'string', example: 'Password must be at least 12 characters.' },
      requestId: { type: 'string', example: '9f2c1a7e-4b5d-4c8a-9e1f-2a3b4c5d6e7f' },
      details: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            field: { type: 'string', example: 'password' },
            message: { type: 'string', example: 'Password must be at least 12 characters.' },
          },
        },
      },
    },
  };
  components.schemas = schemas as typeof components.schemas;
  swaggerDocument.components = components;

  SwaggerModule.setup('api/docs', app, swaggerDocument);

  await app.listen(port);
  logger.log(`BorrowBox API listening on http://localhost:${port}/api/v1`);
  logger.log(`Health: http://localhost:${port}/api/v1/health/live`);
}

void bootstrap();
