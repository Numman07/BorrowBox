import { Module } from '@nestjs/common';
import { AccountModule } from '../account/account.module';
import { ConfigService } from '@nestjs/config';
import { MulterModule } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Env } from '../config/env.validation';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../database/database.module';
import { StorageModule } from '../storage/storage.module';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

/**
 * Reports (blueprint §5.8). Evidence uploads use in-memory
 * multer storage, exactly like booking evidence: the file is
 * validated by signature and re-encoded in ReportsService
 * before it is written to disk. The size limit comes from
 * MAX_UPLOAD_BYTES (blueprint §12.4).
 */
@Module({
  imports: [
    AccountModule,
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
  controllers: [ReportsController],
  providers: [ReportsService],
  exports: [ReportsService],
})
export class ReportsModule {}
