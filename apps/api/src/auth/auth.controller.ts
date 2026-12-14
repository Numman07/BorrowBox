import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { MessageResponseDto } from '../common/response.dto';
import { AuthUserResponseDto } from '../users/dto/user-response.dto';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import type { Env } from '../config/env.validation';
import { AuthService } from './auth.service';
import { CsrfGuard } from './csrf.guard';
import { CurrentSession, CurrentUser } from './current-user.decorator';
import { RateLimit } from './rate-limit.decorator';
import { SessionAuthGuard } from './session-auth.guard';
import { clearAuthCookies, setAuthCookies } from './cookies';
import type { SessionMeta, SessionUser } from './session.service';
import {
  ForgotPasswordDto,
  LoginDto,
  RegisterDto,
  ResetPasswordDto,
  VerifyEmailDto,
} from './dto/auth.dto';
import type { PrivateUserResponse } from '../users/user-serializers';

/**
 * Authentication endpoints (blueprint §11.2).
 *
 * - All mutations require a CSRF token (CsrfGuard).
 * - Session cookies are HttpOnly + SameSite=Lax (+ Secure in
 *   production); the frontend reads the CSRF cookie and sends it
 *   in the X-CSRF-Token header.
 * - Login failures are one generic 401 for every cause.
 * - Forgot/reset/verify responses never reveal whether an email or
 *   token exists beyond the generic message.
 */
@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  private sessionMeta(req: Request): SessionMeta {
    return {
      userAgent: req.headers['user-agent'],
      ipAddress: req.ip,
    };
  }

  private setCookies(res: Response, rawToken: string, rawCsrfToken: string): void {
    const isProduction = this.config.get('NODE_ENV', { infer: true }) === 'production';
    const ttlDays = this.config.get('SESSION_TTL_DAYS', { infer: true });
    setAuthCookies(res, isProduction, ttlDays, rawToken, rawCsrfToken);
  }

  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(CsrfGuard)
  @RateLimit({ prefix: 'register', max: 5, windowMs: 60 * 60 * 1000 })
  @ApiCreatedResponse({ type: AuthUserResponseDto })
  async register(
    @Body() dto: RegisterDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ user: PrivateUserResponse }> {
    const { user, session } = await this.auth.register(dto, this.sessionMeta(req));
    this.setCookies(res, session.rawToken, session.rawCsrfToken);
    return { user };
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  @RateLimit({ prefix: 'login', max: 5, windowMs: 15 * 60 * 1000, bodyField: 'email' })
  @ApiOkResponse({ type: AuthUserResponseDto })
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ user: PrivateUserResponse }> {
    const result = await this.auth.login(dto, this.sessionMeta(req));
    if (result === null) {
      throw new UnauthorizedException({
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password.',
      });
    }
    this.setCookies(res, result.session.rawToken, result.session.rawCsrfToken);
    return { user: result.user };
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionAuthGuard, CsrfGuard)
  @ApiOkResponse({ type: MessageResponseDto })
  async logout(
    @CurrentSession() session: { id: string },
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ message: string }> {
    await this.auth.logout(session.id);
    clearAuthCookies(res);
    return { message: 'Logged out.' };
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionAuthGuard, CsrfGuard)
  @ApiOkResponse({ type: AuthUserResponseDto })
  async refresh(
    @CurrentSession() session: { id: string },
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ user: PrivateUserResponse }> {
    const result = await this.auth.refresh(session.id, this.sessionMeta(req));
    if (result === null) {
      throw new UnauthorizedException({
        code: 'UNAUTHORIZED',
        message: 'Your session has expired. Please log in again.',
      });
    }
    this.setCookies(res, result.session.rawToken, result.session.rawCsrfToken);
    return { user: result.user };
  }

  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  @RateLimit({ prefix: 'forgot-password', max: 5, windowMs: 60 * 60 * 1000 })
  @ApiOkResponse({ type: MessageResponseDto })
  async forgotPassword(@Body() dto: ForgotPasswordDto): Promise<{ message: string }> {
    await this.auth.forgotPassword(dto);
    return {
      message: 'If an account exists for this email, a password reset link has been sent.',
    };
  }

  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  @RateLimit({ prefix: 'reset-password', max: 10, windowMs: 60 * 60 * 1000 })
  @ApiOkResponse({ type: MessageResponseDto })
  async resetPassword(@Body() dto: ResetPasswordDto): Promise<{ message: string }> {
    const ok = await this.auth.resetPassword(dto);
    if (!ok) {
      throw new BadRequestException({
        code: 'INVALID_TOKEN',
        message: 'The reset link is invalid or has expired.',
      });
    }
    return { message: 'Your password has been reset. Please log in with your new password.' };
  }

  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  @RateLimit({ prefix: 'verify-email', max: 10, windowMs: 60 * 60 * 1000 })
  @ApiOkResponse({ type: MessageResponseDto })
  async verifyEmail(@Body() dto: VerifyEmailDto): Promise<{ message: string }> {
    const ok = await this.auth.verifyEmail(dto);
    if (!ok) {
      throw new BadRequestException({
        code: 'INVALID_TOKEN',
        message: 'The verification link is invalid or has expired.',
      });
    }
    return { message: 'Your email has been verified.' };
  }

  @Post('resend-verification')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionAuthGuard, CsrfGuard)
  @RateLimit({ prefix: 'resend-verification', max: 5, windowMs: 60 * 60 * 1000 })
  @ApiOkResponse({ type: MessageResponseDto })
  async resendVerification(@CurrentUser() user: SessionUser): Promise<{ message: string }> {
    const result = await this.auth.resendVerification(user);
    return {
      message:
        result === 'already-verified'
          ? 'Your email is already verified.'
          : 'A new verification email has been sent.',
    };
  }
}
