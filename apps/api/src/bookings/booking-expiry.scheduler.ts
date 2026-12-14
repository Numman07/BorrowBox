import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { BookingsService } from './bookings.service';

/**
 * Hourly sweep that expires PENDING bookings whose start date has
 * passed. Safe to run twice (expired bookings are not PENDING), and
 * the approve/reject/cancel paths expire a stale booking first, so
 * the sweep is a safety net rather than the only expiry path.
 *
 * Implemented with a native timer instead of @nestjs/schedule:
 * @nestjs/schedule 12 is ESM-only ("type": "module") and cannot be
 * loaded by this project's CommonJS Jest setup, while a timer needs
 * no extra dependency. The timer is unref'd so it never keeps a
 * test process or one-off script alive, and cleared on shutdown.
 */
@Injectable()
export class BookingExpiryScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BookingExpiryScheduler.name);
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly bookingsService: BookingsService) {}

  onModuleInit(): void {
    this.timer = setInterval(() => void this.expireStalePendingBookings(), 60 * 60 * 1000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
  }

  async expireStalePendingBookings(): Promise<void> {
    try {
      const expired = await this.bookingsService.expireStalePendingBookings();
      if (expired > 0) {
        this.logger.log(`Expired ${expired} stale pending booking(s).`);
      }
    } catch (error) {
      this.logger.error('Failed to expire stale pending bookings.', error);
    }
  }
}
