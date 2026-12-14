import { Module } from '@nestjs/common';
import { StorageService } from './storage.service';

/** Local storage adapter module (blueprint §10). */
@Module({
  providers: [StorageService],
  exports: [StorageService],
})
export class StorageModule {}
