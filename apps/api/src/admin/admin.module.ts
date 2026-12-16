import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../database/database.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { StorageModule } from '../storage/storage.module';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { AccountModule } from '../account/account.module';

/** Admin and moderation (blueprint §5.8, §11.5). */
@Module({
  imports: [DatabaseModule, AuthModule, NotificationsModule, StorageModule, AccountModule],
  controllers: [AdminController],
  providers: [AdminService],
})
export class AdminModule {}
