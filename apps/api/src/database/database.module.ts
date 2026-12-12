import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';

/**
 * Global database module (blueprint §9.2). Every feature module gets
 * PrismaService by injection; there is exactly one PrismaClient (and
 * therefore one connection pool) for the whole API.
 */
@Global()
@Module({
  providers: [PrismaService],
  exports: [PrismaService],
})
export class DatabaseModule {}
