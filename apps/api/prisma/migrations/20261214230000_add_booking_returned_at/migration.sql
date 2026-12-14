-- Regression fix (independent review, 14 Dec 2026): a dispute
-- opened after an early return must not reacquire the booking's
-- old reservation. Add the durable physical-return marker
-- bookings.returned_at, backfill it from the return record (or
-- the original completion time for legacy rows), and scope the
-- overlap exclusion constraint to bookings that still hold the
-- item. Live disputes (returned_at IS NULL) keep blocking dates
-- exactly as before; post-return disputes never block.

ALTER TABLE "bookings" ADD COLUMN "returned_at" TIMESTAMPTZ(3);

-- Backfill from the owner-confirmed return record where one
-- exists (completed, disputed-after-return and
-- cancelled-after-return bookings alike).
UPDATE "bookings" AS b
SET "returned_at" = rr."owner_confirmed_at"
FROM "return_records" AS rr
WHERE rr."booking_id" = b."id"
  AND rr."owner_confirmed_at" IS NOT NULL
  AND b."returned_at" IS NULL;

-- Legacy fallback: completed or disputed bookings with an
-- original completion time but no confirmed return record were
-- returned before this marker existed.
UPDATE "bookings"
SET "returned_at" = "completed_at"
WHERE "returned_at" IS NULL
  AND "completed_at" IS NOT NULL
  AND "status" IN ('COMPLETED', 'DISPUTED');

ALTER TABLE "bookings" DROP CONSTRAINT "bookings_no_overlapping_confirmed";

ALTER TABLE "bookings" ADD CONSTRAINT "bookings_no_overlapping_confirmed"
  EXCLUDE USING gist (
    "listing_id" WITH =,
    "period" WITH &&
  )
  WHERE (
    "status" IN ('APPROVED', 'READY_FOR_PICKUP', 'ACTIVE', 'RETURN_REQUESTED', 'DISPUTED')
    AND "returned_at" IS NULL
  );
