import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiConsumes, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { IMAGE_FILE_RESPONSE } from '../common/response.dto';
import { CsrfGuard } from '../auth/csrf.guard';
import { SessionAuthGuard } from '../auth/session-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import { RateLimit } from '../auth/rate-limit.decorator';
import type { SessionUser } from '../auth/session.service';
import { AdminMfaGuard } from '../account/mfa.guard';
import type { UploadedImageFile } from '../storage/image-validation';
import { IdentityService } from './identity.service';
import { ReviewIdentityDto } from './dto/identity.dto';

/**
 * Identity (NID) verification — member side.
 *
 * Listing items never needs this; borrowing does. The member
 * only ever sees their own status, never the stored photos.
 */
@ApiTags('Identity')
@Controller('users/me/identity')
export class IdentityController {
  constructor(private readonly identity: IdentityService) {}

  @Get()
  @UseGuards(SessionAuthGuard)
  async getMine(@CurrentUser() user: SessionUser) {
    return this.identity.getMyStatus(user.id);
  }

  @Post()
  @ApiConsumes('multipart/form-data')
  @RateLimit({ prefix: 'identity-submit', max: 10, windowMs: 60 * 60 * 1000 })
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionAuthGuard, CsrfGuard)
  @UseInterceptors(
    FileFieldsInterceptor([
      { name: 'front', maxCount: 1 },
      { name: 'back', maxCount: 1 },
    ]),
  )
  async submit(
    @CurrentUser() user: SessionUser,
    @UploadedFiles() files: { front?: UploadedImageFile[]; back?: UploadedImageFile[] },
  ) {
    const front = files.front?.[0];
    if (front === undefined) {
      throw new BadRequestException({
        code: 'BAD_REQUEST',
        message: 'Add a photo of the front of your NID card.',
      });
    }
    return this.identity.submit(user.id, front, files.back?.[0]);
  }
}

/**
 * Identity review — admin side. ADMIN only (not moderators:
 * NID photos are too sensitive for a wider staff circle) and
 * MFA-gated like every other admin route. Every photo view is
 * audit-logged in the service.
 */
@ApiTags('Admin')
@Controller('admin/identity-verifications')
@UseGuards(SessionAuthGuard, CsrfGuard, RolesGuard, AdminMfaGuard)
export class AdminIdentityController {
  constructor(private readonly identity: IdentityService) {}

  @Get()
  @Roles('ADMIN')
  async list(
    @Query('status') status?: string,
    @Query('search') search?: string,
    @Query('page') pageRaw?: string,
    @Query('limit') limitRaw?: string,
  ) {
    return this.identity.listForAdmin({
      status,
      search,
      page: Number.parseInt(pageRaw ?? '1', 10) || 1,
      limit: Number.parseInt(limitRaw ?? '20', 10) || 20,
    });
  }

  @Get(':id/image/:side')
  @Roles('ADMIN')
  @ApiOkResponse(IMAGE_FILE_RESPONSE)
  async getImage(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('side') side: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    if (side !== 'front' && side !== 'back') {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Photo not found.' });
    }
    const file = await this.identity.getImageForAdmin(user.id, id, side);
    if (file === null) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Photo not found.' });
    }
    const buffer = await this.identity.readImageFile(file.path);
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Length', buffer.length);
    // Identity photo: never cached, never shared.
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Disposition', 'inline');
    res.send(buffer);
  }

  @Patch(':id/approve')
  @Roles('ADMIN')
  async approve(@CurrentUser() user: SessionUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.identity.review(user.id, id, 'APPROVED', undefined);
  }

  @Patch(':id/reject')
  @Roles('ADMIN')
  async reject(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReviewIdentityDto,
  ) {
    return this.identity.review(user.id, id, 'REJECTED', dto.reason);
  }
}
