import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MulterModule } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Env } from '../config/env.validation';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../database/database.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { StorageModule } from '../storage/storage.module';
import { BookingExpiryScheduler } from './booking-expiry.scheduler';
import { BookingsController, ListingBookingsController } from './bookings.controller';
import { BookingsService } from './bookings.service';

/**
 * Bookings module (blueprint §5.4, §5.5, §11.4).
 *
 * Evidence uploads use in-memory multer storage: the file is
 * validated by signature and re-encoded in BookingsService
 * before it is written to disk, so an invalid file never lands
 * on the filesystem. The size limit comes from MAX_UPLOAD_BYTES
 * (blueprint §12.4).
 */
@Module({
  imports: [
    DatabaseModule,
    AuthModule,
    StorageModule,
    NotificationsModule,
    MulterModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        storage: memoryStorage(),
        limits: {
          fileSize: config.get('MAX_UPLOAD_BYTES', { infer: true }),
          files: 1,
          fields: 10,
          parts: 12,
          fieldSize: 8192,
          fieldNameSize: 100,
        },
      }),
    }),
  ],
  controllers: [BookingsController, ListingBookingsController],
  providers: [BookingsService, BookingExpiryScheduler],
  exports: [BookingsService],
})
export class BookingsModule {}
