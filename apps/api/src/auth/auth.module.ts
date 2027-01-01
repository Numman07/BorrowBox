import { Module, type MiddlewareConsumer, type NestModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { DatabaseModule } from '../database/database.module';
import { MailModule } from '../mail/mail.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { CsrfCookieMiddleware } from './csrf-cookie.middleware';
import { CsrfGuard } from './csrf.guard';
import { OptionalSessionAuthGuard } from './optional-session-auth.guard';
import { PasswordService } from './password.service';
import { RateLimitGuard } from './rate-limit.guard';
import { RateLimitStore } from './rate-limit.store';
import { RolesGuard } from './roles.guard';
import { SecurityAlertsService } from './security-alerts.service';
import { SessionAuthGuard } from './session-auth.guard';
import { SessionService } from './session.service';
import { TokenService } from './tokens.service';

/**
 * Authentication module (blueprint §5.1, §11.2, §12.1).
 *
 * Exports the session service and the guards so the Users module
 * (and later phases) can authenticate and authorize requests with
 * the same session store. The CSRF cookie middleware runs for every
 * route so unauthenticated forms can get a token. The rate-limit
 * guard is global: routes without @RateLimit pass through it.
 */
@Module({
  imports: [DatabaseModule, MailModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    SecurityAlertsService,
    PasswordService,
    TokenService,
    SessionService,
    SessionAuthGuard,
    OptionalSessionAuthGuard,
    CsrfGuard,
    RolesGuard,
    RateLimitStore,
    { provide: APP_GUARD, useClass: RateLimitGuard },
  ],
  exports: [
    AuthService,
    SecurityAlertsService,
    PasswordService,
    TokenService,
    SessionService,
    SessionAuthGuard,
    OptionalSessionAuthGuard,
    CsrfGuard,
    RolesGuard,
    RateLimitStore,
  ],
})
export class AuthModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(CsrfCookieMiddleware).forRoutes('*');
  }
}
