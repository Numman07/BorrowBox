import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../database/database.module';
import { SavedController } from './saved.controller';
import { SavedService } from './saved.service';

/** Saved items (blueprint §7.2). */
@Module({
  // AuthModule supplies SessionService for the SessionAuthGuard
  // and CsrfGuard used by the controller; without it the app
  // fails to boot (the guards cannot be instantiated).
  imports: [DatabaseModule, AuthModule],
  controllers: [SavedController],
  providers: [SavedService],
})
export class SavedModule {}
