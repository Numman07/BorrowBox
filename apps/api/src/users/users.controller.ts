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
  Query,
  Post,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBody, ApiConsumes, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { IMAGE_FILE_RESPONSE, MessageResponseDto } from '../common/response.dto';
import {
  AuthUserResponseDto,
  AvatarResponseDto,
  BlockedUsersResponseDto,
  BlockStateResponseDto,
  PrivateUserResponseDto,
  PublicUserResponseDto,
} from './dto/user-response.dto';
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
import { PaginatedListingsResponseDto } from '../listings/dto/listing-response.dto';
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
  @ApiOkResponse({ type: PrivateUserResponseDto })
  async getMe(@CurrentUser() user: SessionUser): Promise<PrivateUserResponse> {
    return this.users.getPrivateProfile(user.id);
  }

  @Patch('me')
  @UseGuards(SessionAuthGuard, CsrfGuard)
  @ApiOkResponse({ type: PrivateUserResponseDto })
  async updateMe(
    @CurrentUser() user: SessionUser,
    @Body() dto: UpdateProfileDto,
  ): Promise<PrivateUserResponse> {
    return this.users.updateProfile(user.id, dto);
  }

  @Patch('me/password')
  @RateLimit({ prefix: 'password-change', max: 5, windowMs: 15 * 60 * 1000 })
  @UseGuards(SessionAuthGuard, CsrfGuard)
  @ApiOkResponse({ type: AuthUserResponseDto })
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
  @RateLimit({ prefix: 'deletion-request', max: 5, windowMs: 15 * 60 * 1000 })
  @UseGuards(SessionAuthGuard, CsrfGuard)
  @ApiOkResponse({ type: MessageResponseDto })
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

  @Get('me/blocks')
  @UseGuards(SessionAuthGuard)
  @ApiOkResponse({ type: BlockedUsersResponseDto })
  async listBlocks(@CurrentUser() user: SessionUser) {
    return this.users.listBlockedUsers(user.id);
  }

  @Post(':id/block')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionAuthGuard, CsrfGuard)
  @ApiOkResponse({ type: BlockStateResponseDto })
  async block(@CurrentUser() user: SessionUser, @Param('id') id: string) {
    return this.users.blockUser(user.id, id);
  }

  @Delete(':id/block')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionAuthGuard, CsrfGuard)
  @ApiOkResponse({ type: BlockStateResponseDto })
  async unblock(@CurrentUser() user: SessionUser, @Param('id') id: string) {
    return this.users.unblockUser(user.id, id);
  }

  @Get(':id/public')
  @ApiOkResponse({ type: PublicUserResponseDto })
  async getPublic(@Param('id') id: string): Promise<PublicUserResponse> {
    const profile = await this.users.getPublicProfile(id);
    if (profile === null) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'User not found.' });
    }
    return profile;
  }

  @Get(':id/listings')
  @ApiOkResponse({ type: PaginatedListingsResponseDto })
  async getPublicListings(
    @Param('id') id: string,
    @Query('page') pageRaw?: string,
    @Query('limit') limitRaw?: string,
  ) {
    const page = Math.min(1000, Math.max(1, Number.parseInt(pageRaw ?? '1', 10) || 1));
    const limit = Math.min(50, Math.max(1, Number.parseInt(limitRaw ?? '20', 10) || 20));
    const result = await this.users.listPublicListings(id, page, limit);
    if (result === null) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'User not found.' });
    }
    return result;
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
  @ApiOkResponse({ type: AvatarResponseDto })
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
  @ApiOkResponse(IMAGE_FILE_RESPONSE)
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
