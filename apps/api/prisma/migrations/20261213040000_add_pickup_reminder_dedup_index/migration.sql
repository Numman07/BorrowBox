-- Deduplicate pickup reminders (blueprint §5.6, §15).
-- A booking must have at most one PICKUP_REMINDER notification per
-- borrower. The reminder sweep checks first, but this partial unique
-- index makes a duplicate impossible even if two sweeps race (the
-- loser gets a unique-violation error, which the service catches and
-- skips). Other notification types are unaffected: a booking
-- legitimately produces several notifications of other types over
-- its life, so no uniqueness is imposed on them.
CREATE UNIQUE INDEX "notifications_one_pickup_reminder_per_booking"
  ON "notifications" ("user_id", "type", "target_type", "target_id")
  WHERE "type" = 'PICKUP_REMINDER';
