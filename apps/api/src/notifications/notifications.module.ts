import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../database/database.module';
import { NotificationReminderScheduler } from './notification-reminder.scheduler';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { MailModule } from '../mail/mail.module';

/** In-app notifications (blueprint §5.6, §15). */
@Module({
  // AuthModule supplies SessionService for the SessionAuthGuard
  // and CsrfGuard used by the controller; without it the app
  // fails to boot (the guards cannot be instantiated).
  imports: [DatabaseModule, AuthModule, MailModule],
  controllers: [NotificationsController],
  providers: [NotificationsService, NotificationReminderScheduler],
  exports: [NotificationsService],
})
export class NotificationsModule {}
