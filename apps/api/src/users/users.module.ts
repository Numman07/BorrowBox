import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MulterModule } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Env } from '../config/env.validation';
import { DatabaseModule } from '../database/database.module';
import { AuthModule } from '../auth/auth.module';
import { StorageModule } from '../storage/storage.module';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

/**
 * Profiles module (blueprint §11.2).
 *
 * Avatar uploads use in-memory multer storage: the file is validated
 * by its signature in UsersService before it is written to disk,
 * so an invalid file never lands on the filesystem. The size limit
 * comes from MAX_UPLOAD_BYTES (blueprint §12.4).
 */
@Module({
  imports: [
    DatabaseModule,
    AuthModule,
    StorageModule,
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
  controllers: [UsersController],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
