import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MulterModule } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Env } from '../config/env.validation';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../database/database.module';
import { StorageModule } from '../storage/storage.module';
import { CategoriesController } from './categories.controller';
import { ListingsController } from './listings.controller';
import { ListingsService } from './listings.service';

/**
 * Listings module (blueprint §5.2, §5.3, §11.3).
 *
 * Image uploads use in-memory multer storage: the file is
 * validated by signature and re-encoded in ListingsService before
 * it is written to disk, so an invalid file never lands on the
 * filesystem. The size limit comes from MAX_UPLOAD_BYTES
 * (blueprint §12.4).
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
  controllers: [ListingsController, CategoriesController],
  providers: [ListingsService],
  exports: [ListingsService],
})
export class ListingsModule {}
