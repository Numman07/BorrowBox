-- MANDATORY before `prisma migrate deploy` on existing data
-- (review R2): preserves conflicting rows that the uniqueness
-- migration would otherwise remove. Take a verified backup
-- first (npm run local:backup). Safe to run repeatedly.
--   psql -U postgres -d borrowbox -f scripts/migration-preflight.sql
\set ON_ERROR_STOP on
BEGIN;
CREATE TABLE IF NOT EXISTS "platform_setting_history_archive" (
    "id" UUID NOT NULL, "key" VARCHAR(64) NOT NULL,
    "value" TEXT NOT NULL, "version" INTEGER NOT NULL,
    "changed_by_id" UUID, "reason" VARCHAR(500) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "archived_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archive_reason" VARCHAR(200) NOT NULL DEFAULT 'duplicate (key, version) at migration'
);
INSERT INTO "platform_setting_history_archive"
  ("id","key","value","version","changed_by_id","reason","created_at")
SELECT a."id",a."key",a."value",a."version",a."changed_by_id",a."reason",a."created_at"
FROM "platform_setting_history" a
WHERE EXISTS (SELECT 1 FROM "platform_setting_history" b
  WHERE a."key"=b."key" AND a."version"=b."version"
    AND (b."created_at"<a."created_at"
      OR (b."created_at"=a."created_at" AND b."id"<a."id")))
ON CONFLICT DO NOTHING;
DELETE FROM "platform_setting_history" a
WHERE EXISTS (SELECT 1 FROM "platform_setting_history" b
  WHERE a."key"=b."key" AND a."version"=b."version"
    AND (b."created_at"<a."created_at"
      OR (b."created_at"=a."created_at" AND b."id"<a."id")));
UPDATE "email_change_requests" a SET "status"='SUPERSEDED'
WHERE a."status"='PENDING' AND EXISTS (
  SELECT 1 FROM "email_change_requests" b
  WHERE b."user_id"=a."user_id" AND b."status"='PENDING'
    AND (b."created_at">a."created_at"
      OR (b."created_at"=a."created_at" AND b."id">a."id")));
SELECT 'archived history rows' AS check_name, count(*) FROM platform_setting_history_archive;
COMMIT;
