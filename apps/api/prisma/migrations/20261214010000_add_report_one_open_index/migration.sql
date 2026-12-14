-- One open report per reporter per target (blueprint §5.8).
-- The service checks for an existing OPEN/IN_REVIEW report
-- before creating, but two concurrent submissions could both
-- pass that check. This partial unique index makes the
-- duplicate impossible at the database level (the loser gets
-- a unique-violation error, which the service maps to the
-- same 409 REPORT_ALREADY_OPEN). Closed reports
-- (ACTION_TAKEN/DISMISSED) are unaffected: reporting the same
-- target again after closure stays possible.
-- Note: if a database already contains duplicate open reports
-- for one reporter/target, this migration fails loudly instead
-- of silently deleting moderation history; resolve the
-- duplicates first, then re-run.
CREATE UNIQUE INDEX "reports_one_open_per_reporter_target"
  ON "reports" ("reporter_id", "target_type", "target_id")
  WHERE "status" IN ('OPEN', 'IN_REVIEW');
