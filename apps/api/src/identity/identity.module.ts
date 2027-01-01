import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MulterModule } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Env } from '../config/env.validation';
import { AccountModule } from '../account/account.module';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../database/database.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { StorageModule } from '../storage/storage.module';
import { AdminIdentityController, IdentityController } from './identity.controller';
import { IdentityService } from './identity.service';

/**
 * Identity (NID) verification. Uploads use in-memory multer:
 * photos are validated and re-encoded before storage, so an
 * invalid file never lands anywhere.
 */
@Module({
  imports: [
    DatabaseModule,
    AuthModule,
    AccountModule,
    NotificationsModule,
    StorageModule,
    MulterModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        storage: memoryStorage(),
        limits: {
          fileSize: config.get('MAX_UPLOAD_BYTES', { infer: true }),
          files: 2,
          fields: 5,
          parts: 8,
          fieldSize: 8192,
          fieldNameSize: 100,
        },
      }),
    }),
  ],
  controllers: [IdentityController, AdminIdentityController],
  providers: [IdentityService],
  exports: [IdentityService],
})
export class IdentityModule {}
