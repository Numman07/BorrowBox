-- Phase 8: add ACCOUNT_WARNING to NotificationType for the
-- moderator "warn user" action (blueprint §5.8). Adding an enum
-- value is additive and cannot run inside a transaction block;
-- Prisma Migrate runs this statement outside a transaction.
ALTER TYPE "NotificationType" ADD VALUE 'ACCOUNT_WARNING';
