-- Add REPORT_UPDATED to NotificationType so the reporter is
-- notified when staff change a report's status (the Safety
-- page promises a notification; previously none was sent).
-- Adding an enum value is additive and cannot run inside a
-- transaction block; Prisma Migrate runs this statement
-- outside a transaction.
ALTER TYPE "NotificationType" ADD VALUE 'REPORT_UPDATED';
