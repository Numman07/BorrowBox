-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "TargetType" ADD VALUE 'REPORT';
ALTER TYPE "TargetType" ADD VALUE 'DISPUTE';

-- NOTE: Prisma's diff also generated
--   ALTER TABLE "bookings" ALTER COLUMN "period" DROP DEFAULT;
-- That line was REMOVED by hand: "period" is a GENERATED ALWAYS
-- column (see the init migration) and PostgreSQL refuses to drop
-- its default — applying it fails the migration. The generation
-- expression is the column's default by design. Any future
-- migration that re-generates this line must have it removed too
-- (see docs/database/migrations.md).

-- Booking owner must match the listing owner (blueprint §10.3).
-- A CHECK constraint cannot reference another table, so a trigger
-- enforces it. It also blocks a disguised self-booking, where the
-- listing owner is smuggled in as the borrower while another user
-- is named owner. A missing listing is left to the foreign key
-- (bookings_listing_id_fkey), which rejects it with P2003 — the
-- trigger only fires when the listing exists and the owner differs.
CREATE OR REPLACE FUNCTION check_booking_listing_owner()
RETURNS trigger AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM listings
    WHERE id = NEW.listing_id AND owner_id <> NEW.owner_id
  ) THEN
    RAISE EXCEPTION 'booking owner does not match listing owner'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER bookings_listing_owner_match
  BEFORE INSERT OR UPDATE OF listing_id, owner_id ON bookings
  FOR EACH ROW EXECUTE FUNCTION check_booking_listing_owner();
