import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { CsrfGuard } from '../auth/csrf.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { RateLimit } from '../auth/rate-limit.decorator';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { SessionAuthGuard } from '../auth/session-auth.guard';
import type { SessionUser } from '../auth/session.service';
import { AdminMfaGuard } from '../account/mfa.guard';
import {
  CreateSupportTicketDto,
  StaffSupportReplyDto,
  SupportReplyDto,
  SupportTicketResponseDto,
  SupportTicketsListResponseDto,
} from './support.dto';
import { SupportService } from './support.service';

@ApiTags('Support')
@Controller('support/tickets')
@UseGuards(SessionAuthGuard, CsrfGuard)
export class SupportController {
  constructor(private readonly support: SupportService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RateLimit({ prefix: 'support-create', max: 10, windowMs: 60 * 60 * 1000 })
  @ApiCreatedResponse({ type: SupportTicketResponseDto })
  async create(@CurrentUser() user: SessionUser, @Body() dto: CreateSupportTicketDto) {
    return this.support.create(user.id, dto.subject, dto.category ?? 'general', dto.body);
  }

  @Get()
  @ApiOkResponse({ type: SupportTicketsListResponseDto })
  async listMine(
    @CurrentUser() user: SessionUser,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.support.listMine(
      user.id,
      Math.max(1, Number(page ?? 1) || 1),
      Math.min(50, Math.max(1, Number(limit ?? 20) || 20)),
    );
  }

  @Get(':id')
  @ApiOkResponse({ type: SupportTicketResponseDto })
  async getMine(@CurrentUser() user: SessionUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.support.getMine(user.id, id);
  }

  @Post(':id/replies')
  @HttpCode(HttpStatus.OK)
  @RateLimit({ prefix: 'support-reply', max: 30, windowMs: 60 * 60 * 1000 })
  @ApiOkResponse({ type: SupportTicketResponseDto })
  async replyMine(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SupportReplyDto,
  ) {
    return this.support.replyMine(user.id, id, dto.body);
  }
}

@ApiTags('Admin')
@Controller('admin/support/tickets')
@UseGuards(SessionAuthGuard, CsrfGuard, RolesGuard, AdminMfaGuard)
export class AdminSupportController {
  constructor(private readonly support: SupportService) {}

  @Get()
  @Roles('MODERATOR', 'ADMIN')
  @ApiOkResponse({ type: SupportTicketsListResponseDto })
  async listStaff(
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.support.listStaff(
      status,
      Math.max(1, Number(page ?? 1) || 1),
      Math.min(50, Math.max(1, Number(limit ?? 20) || 20)),
    );
  }

  @Get(':id')
  @Roles('MODERATOR', 'ADMIN')
  @ApiOkResponse({ type: SupportTicketResponseDto })
  async getStaff(@Param('id', ParseUUIDPipe) id: string) {
    return this.support.getStaff(id);
  }

  @Post(':id/replies')
  @HttpCode(HttpStatus.OK)
  @Roles('MODERATOR', 'ADMIN')
  @ApiOkResponse({ type: SupportTicketResponseDto })
  async replyStaff(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: StaffSupportReplyDto,
  ) {
    return this.support.replyStaff(user.id, id, dto.body, dto.status, dto.staffOnly === true);
  }
}
