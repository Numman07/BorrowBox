import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { NotificationsService } from './notifications.service';

/**
 * Hourly sweep that sends pickup reminders for bookings whose
 * pickup window opens within the next 24 hours. Safe to run
 * twice: the service skips bookings that already have a reminder,
 * and the partial unique index rejects a racing duplicate.
 *
 * Implemented with a native timer instead of @nestjs/schedule:
 * @nestjs/schedule 12 is ESM-only and cannot be loaded by this
 * project's CommonJS Jest setup, while a timer needs no extra
 * dependency. The timer is unref'd so it never keeps a test
 * process or one-off script alive, and cleared on shutdown.
 */
@Injectable()
export class NotificationReminderScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationReminderScheduler.name);
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly notificationsService: NotificationsService) {}

  onModuleInit(): void {
    this.timer = setInterval(() => void this.sendPickupReminders(), 60 * 60 * 1000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
  }

  async sendPickupReminders(): Promise<void> {
    try {
      const result = await this.notificationsService.sendPickupReminders();
      if (result.sent > 0) {
        this.logger.log(`Sent ${result.sent} pickup reminder(s).`);
      }
    } catch (error) {
      this.logger.error('Failed to send pickup reminders.', error);
    }
  }
}
