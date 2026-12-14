import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { Logger, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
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
  SwaggerModule.setup('api/docs', app, swaggerDocument);

  await app.listen(port);
  logger.log(`BorrowBox API listening on http://localhost:${port}/api/v1`);
  logger.log(`Health: http://localhost:${port}/api/v1/health/live`);
}

void bootstrap();
