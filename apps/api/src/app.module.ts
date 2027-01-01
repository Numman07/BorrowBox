import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { join } from 'node:path';
import { validateEnv } from './config/env.validation';
import { AuthModule } from './auth/auth.module';
import { BookingsModule } from './bookings/bookings.module';
import { DatabaseModule } from './database/database.module';
import { HealthModule } from './health/health.module';
import { ListingsModule } from './listings/listings.module';
import { MessagesModule } from './messages/messages.module';
import { NotificationsModule } from './notifications/notifications.module';
import { AdminModule } from './admin/admin.module';
import { ReportsModule } from './reports/reports.module';
import { ReviewsModule } from './reviews/reviews.module';
import { SavedModule } from './saved/saved.module';
import { StorageModule } from './storage/storage.module';
import { UsersModule } from './users/users.module';
import { AuditModule } from './common/audit.module';
import { AccountModule } from './account/account.module';
import { SupportModule } from './support/support.module';
import { SeoModule } from './seo/seo.module';
import { IdentityModule } from './identity/identity.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnv,
      cache: true,
      // .env lives at the monorepo root. Resolve it from this file's
      // location so the API finds it whether it is started from the
      // repo root, from apps/api, in dev (src/) or from dist/.
      // (src/ and dist/ are both 3 levels below the root.)
      envFilePath: join(__dirname, '..', '..', '..', '.env'),
    }),
    DatabaseModule,
    AuditModule,
    HealthModule,
    AuthModule,
    UsersModule,
    StorageModule,
    ListingsModule,
    BookingsModule,
    MessagesModule,
    NotificationsModule,
    ReviewsModule,
    ReportsModule,
    AdminModule,
    SavedModule,
    AccountModule,
    SupportModule,
    SeoModule,
    IdentityModule,
  ],
})
export class AppModule {}
