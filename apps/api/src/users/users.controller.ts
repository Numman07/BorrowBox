import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Patch,
  Post,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { FileInterceptor } from '@nestjs/platform-express';
import { RateLimit } from '../auth/rate-limit.decorator';
import type { UploadedImageFile } from '../storage/image-validation';
import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import type { Env } from '../config/env.validation';
import { CsrfGuard } from '../auth/csrf.guard';
import { CurrentSession, CurrentUser } from '../auth/current-user.decorator';
import { SessionAuthGuard } from '../auth/session-auth.guard';
import { clearAuthCookies, setAuthCookies } from '../auth/cookies';
import type { SessionUser } from '../auth/session.service';
import { UsersService } from './users.service';
import { ChangePasswordDto, RequestDeletionDto, UpdateProfileDto } from './dto/users.dto';
import type { PrivateUserResponse, PublicUserResponse } from './user-serializers';

/**
 * Profile endpoints (blueprint §11.2).
 *
 * - /users/me and its sub-routes are the authenticated user's own
 *   profile: no user-id parameter, so there is no ID to tamper
 *   with (IDOR by design, blueprint §12.2).
 * - /users/:id/public returns only public fields; suspended and
 *   deletion-pending accounts are hidden.
 * - Password change and deletion request require the current
 *   password (re-authentication, blueprint §12.1).
 */
@ApiTags('Users')
@Controller('users')
export class UsersController {
  constructor(
    private readonly users: UsersService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  @Get('me')
  @UseGuards(SessionAuthGuard)
  async getMe(@CurrentUser() user: SessionUser): Promise<PrivateUserResponse> {
    return this.users.getPrivateProfile(user.id);
  }

  @Patch('me')
  @UseGuards(SessionAuthGuard, CsrfGuard)
  async updateMe(
    @CurrentUser() user: SessionUser,
    @Body() dto: UpdateProfileDto,
  ): Promise<PrivateUserResponse> {
    return this.users.updateProfile(user.id, dto);
  }

  @Patch('me/password')
  @UseGuards(SessionAuthGuard, CsrfGuard)
  async changePassword(
    @CurrentUser() user: SessionUser,
    @CurrentSession() session: { id: string },
    @Body() dto: ChangePasswordDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ user: PrivateUserResponse }> {
    const result = await this.users.changePassword(user, session.id, dto);
    const isProduction = this.config.get('NODE_ENV', { infer: true }) === 'production';
    const ttlDays = this.config.get('SESSION_TTL_DAYS', { infer: true });
    setAuthCookies(
      res,
      isProduction,
      ttlDays,
      result.session.rawToken,
      result.session.rawCsrfToken,
    );
    return { user: result.user };
  }

  @Delete('me')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionAuthGuard, CsrfGuard)
  async requestDeletion(
    @CurrentUser() user: SessionUser,
    @Body() dto: RequestDeletionDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ message: string }> {
    await this.users.requestDeletion(user, dto);
    clearAuthCookies(res);
    return {
      message:
        'Your account deletion has been requested. Your account is now pending deletion and you have been logged out.',
    };
  }

  @Get(':id/public')
  async getPublic(@Param('id') id: string): Promise<PublicUserResponse> {
    const profile = await this.users.getPublicProfile(id);
    if (profile === null) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'User not found.' });
    }
    return profile;
  }

  @Post('me/avatar')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['avatar'],
      properties: {
        avatar: { type: 'string', format: 'binary', description: 'JPEG, PNG or WebP, up to 5 MB.' },
      },
    },
  })
  @RateLimit({ prefix: 'avatar-upload', max: 60, windowMs: 60 * 1000 })
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionAuthGuard, CsrfGuard)
  @UseInterceptors(FileInterceptor('avatar'))
  async uploadAvatar(
    @CurrentUser() user: SessionUser,
    @UploadedFile() file: UploadedImageFile | undefined,
  ): Promise<{ avatarUrl: string }> {
    if (file === undefined) {
      throw new BadRequestException({
        code: 'BAD_REQUEST',
        message: 'No avatar file was uploaded.',
      });
    }
    const avatarUrl = await this.users.uploadAvatar(user.id, file);
    return { avatarUrl };
  }

  @Get(':id/avatar')
  async getAvatar(
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const file = await this.users.getAvatarFile(id);
    if (file === null) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Avatar not found.' });
    }
    const buffer = await this.users.readAvatarFile(file.path);
    res.type(file.mime).send(buffer);
  }
}
