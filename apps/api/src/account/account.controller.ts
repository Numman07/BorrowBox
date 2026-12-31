import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { CsrfGuard } from '../auth/csrf.guard';
import { CurrentSession, CurrentUser } from '../auth/current-user.decorator';
import { RateLimit } from '../auth/rate-limit.decorator';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { SessionAuthGuard } from '../auth/session-auth.guard';
import type { SessionUser } from '../auth/session.service';
import { MessageResponseDto } from '../common/response.dto';
import {
  AuditVerifyResponseDto,
  CancelledResponseDto,
  DeletionActionResponseDto,
  DeletionRequestsListResponseDto,
  MfaEnrollResponseDto,
  MfaStatusResponseDto,
  DeletionPreviewResponseDto,
  NotificationPreferenceResponseDto,
  PublicSettingsResponseDto,
  PlatformSettingResponseDto,
  PlatformSettingsListResponseDto,
  RecoveryCodesResponseDto,
  SettingHistoryResponseDto,
  VerifiedResponseDto,
  ConfirmEmailChangeDto,
  EmailChangeResponseDto,
  DeletionCompleteDto,
  DeletionHoldDto,
  MfaCodeDto,
  MfaPasswordDto,
  MfaRevokeDto,
  NotificationPreferenceDto,
  RequestEmailChangeDto,
  RestoreSettingDto,
  UpdateSettingDto,
} from './account.dto';
import { EmailChangeService } from './email-change.service';
import { MfaService } from './mfa.service';
import { DeletionService } from './deletion.service';
import { AdminMfaGuard } from './mfa.guard';
import { SettingsService } from '../settings/settings.service';
import { PrismaService } from '../database/prisma.service';
import { AuditService } from '../common/audit.service';

/** Account workflows (Phase 11): email change, MFA,
 * notification preferences. */
@ApiTags('Auth')
@Controller('users/me')
@UseGuards(SessionAuthGuard, CsrfGuard)
export class AccountController {
  constructor(
    private readonly emailChange: EmailChangeService,
    private readonly mfa: MfaService,
    private readonly prisma: PrismaService,
  ) {}

  @Post('email-change')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: EmailChangeResponseDto })
  @RateLimit({ prefix: 'email-change', max: 5, windowMs: 60 * 60 * 1000 })
  async requestEmailChange(@CurrentUser() user: SessionUser, @Body() dto: RequestEmailChangeDto) {
    return this.emailChange.request(user.id, dto.newEmail, dto.password);
  }

  @Get('email-change')
  @ApiOkResponse({ type: EmailChangeResponseDto })
  async emailChangeStatus(@CurrentUser() user: SessionUser) {
    return this.emailChange.status(user.id);
  }

  @Delete('email-change')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: CancelledResponseDto })
  async cancelEmailChange(@CurrentUser() user: SessionUser) {
    return this.emailChange.cancel(user.id);
  }

  @Get('mfa')
  @ApiOkResponse({ type: MfaStatusResponseDto })
  async mfaStatus(@CurrentUser() user: SessionUser) {
    return this.mfa.status(user.id);
  }

  @Post('mfa/enroll')
  @HttpCode(HttpStatus.OK)
  @RateLimit({ prefix: 'mfa-enroll', max: 10, windowMs: 60 * 60 * 1000 })
  @ApiOkResponse({ type: MfaEnrollResponseDto })
  async mfaEnroll(@CurrentUser() user: SessionUser, @Body() dto: MfaPasswordDto) {
    return this.mfa.enroll(user.id, dto.password);
  }

  @Post('mfa/confirm')
  @HttpCode(HttpStatus.OK)
  @RateLimit({ prefix: 'mfa-confirm', max: 10, windowMs: 15 * 60 * 1000 })
  @ApiOkResponse({ type: RecoveryCodesResponseDto })
  async mfaConfirm(
    @CurrentUser() user: SessionUser,
    @CurrentSession() session: { id: string },
    @Body() dto: MfaCodeDto,
  ) {
    return this.mfa.confirm(user.id, dto.code, session.id);
  }

  @Post('mfa/verify')
  @HttpCode(HttpStatus.OK)
  @RateLimit({ prefix: 'mfa-verify', max: 10, windowMs: 15 * 60 * 1000 })
  @ApiOkResponse({ type: VerifiedResponseDto })
  async mfaVerify(
    @CurrentUser() user: SessionUser,
    @CurrentSession() session: { id: string },
    @Body() dto: MfaCodeDto,
  ) {
    return this.mfa.verify(user.id, session.id, dto.code);
  }

  @Post('mfa/recovery-codes')
  @RateLimit({ prefix: 'mfa-recovery', max: 5, windowMs: 15 * 60 * 1000 })
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: RecoveryCodesResponseDto })
  async mfaRecoveryCodes(
    @CurrentUser() user: SessionUser,
    @CurrentSession() session: { id: string },
    @Body() dto: MfaPasswordDto,
  ) {
    return this.mfa.regenerateRecoveryCodes(user.id, dto.password, session.id);
  }

  @Delete('mfa')
  @RateLimit({ prefix: 'mfa-revoke', max: 5, windowMs: 15 * 60 * 1000 })
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: CancelledResponseDto })
  async mfaRevoke(@CurrentUser() user: SessionUser, @Body() dto: MfaRevokeDto) {
    return this.mfa.revoke(user.id, dto.password, dto.code);
  }

  @Get('notification-preferences')
  @ApiOkResponse({ type: NotificationPreferenceResponseDto })
  async notificationPreferences(@CurrentUser() user: SessionUser) {
    const row = await this.prisma.notificationPreference.findUnique({ where: { userId: user.id } });
    return {
      emailEnabled: row?.emailEnabled ?? false,
      bookingEmails: row?.bookingEmails ?? true,
      messageEmails: row?.messageEmails ?? true,
    };
  }

  @Patch('notification-preferences')
  @ApiOkResponse({ type: NotificationPreferenceResponseDto })
  async updateNotificationPreferences(
    @CurrentUser() user: SessionUser,
    @Body() dto: NotificationPreferenceDto,
  ) {
    const before = await this.prisma.notificationPreference.findUnique({
      where: { userId: user.id },
    });
    const row = await this.prisma.notificationPreference.upsert({
      where: { userId: user.id },
      update: dto,
      create: { userId: user.id, ...dto },
    });
    if (dto.emailEnabled && before?.emailEnabled !== true) {
      // No historical mail on later opt-in: existing unsent
      // notifications are closed for email delivery.
      await this.prisma.notification.updateMany({
        where: { userId: user.id, emailSentAt: null },
        data: { emailAttempts: 3 },
      });
    }
    return {
      emailEnabled: row.emailEnabled,
      bookingEmails: row.bookingEmails,
      messageEmails: row.messageEmails,
    };
  }
}

/** Confirm an email change from the link in the new mailbox.
 * CSRF-protected like the other token entry points. */
@ApiTags('Auth')
@Controller('auth')
export class EmailChangeConfirmController {
  constructor(private readonly emailChange: EmailChangeService) {}

  @Post('confirm-email-change')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  @RateLimit({ prefix: 'email-change-confirm', max: 10, windowMs: 60 * 60 * 1000 })
  @ApiOkResponse({ type: MessageResponseDto })
  async confirm(@Body() dto: ConfirmEmailChangeDto): Promise<{ message: string }> {
    const ok = await this.emailChange.confirm(dto.token);
    return {
      message: ok
        ? 'Your email address has been changed. Please log in with the new address.'
        : 'This confirmation link is invalid or has expired.',
    };
  }
}

/** Public platform settings (guest-safe fields only). */
@ApiTags('Admin')
@Controller('settings')
export class PublicSettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get('public')
  @ApiOkResponse({ type: PublicSettingsResponseDto })
  async publicSettings() {
    return this.settings.publicSettings();
  }
}

/** Admin settings, deletion queue and audit verification. */
@ApiTags('Admin')
@Controller('admin')
@UseGuards(SessionAuthGuard, CsrfGuard, RolesGuard, AdminMfaGuard)
export class AdminAccountController {
  constructor(
    private readonly settings: SettingsService,
    private readonly deletion: DeletionService,
    private readonly audit: AuditService,
  ) {}

  @Get('settings')
  @Roles('ADMIN')
  @ApiOkResponse({ type: PlatformSettingsListResponseDto })
  async listSettings() {
    return { items: await this.settings.list() };
  }

  @Patch('settings/:key')
  @Roles('ADMIN')
  @ApiOkResponse({ type: PlatformSettingResponseDto })
  async updateSetting(
    @CurrentUser() user: SessionUser,
    @Param('key') key: string,
    @Body() dto: UpdateSettingDto,
  ) {
    return this.settings.update(user.id, key, dto.value, dto.expectedVersion, dto.reason);
  }

  @Get('settings/:key/history')
  @Roles('ADMIN')
  @ApiOkResponse({ type: SettingHistoryResponseDto })
  async settingHistory(@Param('key') key: string) {
    return { items: await this.settings.history(key) };
  }

  @Post('settings/:key/restore')
  @HttpCode(HttpStatus.OK)
  @Roles('ADMIN')
  @ApiOkResponse({ type: PlatformSettingResponseDto })
  async restoreSetting(
    @CurrentUser() user: SessionUser,
    @Param('key') key: string,
    @Body() dto: RestoreSettingDto,
  ) {
    return this.settings.restore(user.id, key, dto.version, dto.reason);
  }

  @Get('deletion-requests')
  @Roles('ADMIN')
  @ApiOkResponse({ type: DeletionRequestsListResponseDto })
  async listDeletionRequests(@Query('status') status?: string) {
    return { items: await this.deletion.list(status) };
  }

  @Get('deletion-requests/:id/preview')
  @Roles('ADMIN')
  @ApiOkResponse({ type: DeletionPreviewResponseDto })
  async deletionPreview(@Param('id') id: string) {
    return this.deletion.preview(id);
  }

  @Post('deletion-requests/:id/hold')
  @HttpCode(HttpStatus.OK)
  @Roles('ADMIN')
  @ApiOkResponse({ type: DeletionActionResponseDto })
  async deletionHold(
    @CurrentUser() user: SessionUser,
    @Param('id') id: string,
    @Body() dto: DeletionHoldDto,
  ) {
    return this.deletion.hold(user.id, id, dto.reason);
  }

  @Post('deletion-requests/:id/release')
  @HttpCode(HttpStatus.OK)
  @Roles('ADMIN')
  @ApiOkResponse({ type: DeletionActionResponseDto })
  async deletionRelease(@CurrentUser() user: SessionUser, @Param('id') id: string) {
    return this.deletion.release(user.id, id);
  }

  @Post('deletion-requests/:id/cancel')
  @HttpCode(HttpStatus.OK)
  @Roles('ADMIN')
  @ApiOkResponse({ type: DeletionActionResponseDto })
  async deletionCancel(
    @CurrentUser() user: SessionUser,
    @Param('id') id: string,
    @Body() dto: DeletionHoldDto,
  ) {
    return this.deletion.cancel(user.id, id, dto.reason);
  }

  @Post('deletion-requests/:id/complete')
  @HttpCode(HttpStatus.OK)
  @Roles('ADMIN')
  @ApiOkResponse({ type: DeletionActionResponseDto })
  async deletionComplete(
    @CurrentUser() user: SessionUser,
    @Param('id') id: string,
    @Body() dto: DeletionCompleteDto,
  ) {
    return this.deletion.complete(user.id, id, dto.reason, dto.execute === true);
  }

  @Get('audit-logs/verify')
  @Roles('ADMIN')
  @ApiOkResponse({ type: AuditVerifyResponseDto })
  async verifyAuditChain() {
    return this.audit.verifyChain();
  }
}
