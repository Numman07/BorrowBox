import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../database/database.module';
import { MailModule } from '../mail/mail.module';
import { StorageModule } from '../storage/storage.module';
import {
  AccountController,
  AdminAccountController,
  EmailChangeConfirmController,
  PublicSettingsController,
} from './account.controller';
import { DeletionService } from './deletion.service';
import { EmailChangeService } from './email-change.service';
import { AdminMfaGuard } from './mfa.guard';
import { MfaService } from './mfa.service';
import { SettingsService } from '../settings/settings.service';

/** Phase 11 account workflows: email change, admin MFA,
 * platform settings, deletion completion. */
@Module({
  imports: [DatabaseModule, AuthModule, MailModule, StorageModule],
  controllers: [
    AccountController,
    EmailChangeConfirmController,
    PublicSettingsController,
    AdminAccountController,
  ],
  providers: [EmailChangeService, MfaService, DeletionService, SettingsService, AdminMfaGuard],
  exports: [MfaService, SettingsService, AdminMfaGuard],
})
export class AccountModule {}
