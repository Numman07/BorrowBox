-- Add a staff-only resolution note to disputes (correction A3).
-- The participant-facing summary lives in the DISPUTE_RESOLVED
-- booking event note and the notification body; the staff note is
-- only shown in the admin case view. (The Prisma-generated
-- "bookings"."period" DROP DEFAULT was removed by hand: PostgreSQL
-- refuses it on a generated column — the Phase 2 gotcha.)
ALTER TABLE "disputes" ADD COLUMN "resolution_note" TEXT;
