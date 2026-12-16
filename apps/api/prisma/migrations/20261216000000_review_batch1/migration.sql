-- Review batch 1/2 forward migration.
CREATE TABLE "file_cleanup_tasks" (
    "id" UUID NOT NULL,
    "storage_key" VARCHAR(512) NOT NULL,
    "kind" VARCHAR(32) NOT NULL,
    "reason" VARCHAR(200) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" VARCHAR(500),
    "completed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "file_cleanup_tasks_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "file_cleanup_tasks_completed_at_created_at_idx" ON "file_cleanup_tasks"("completed_at", "created_at");

-- Settings history: one row per (key, version).
DELETE FROM "platform_setting_history" a
USING "platform_setting_history" b
WHERE a."key" = b."key" AND a."version" = b."version" AND a."id" > b."id";
CREATE UNIQUE INDEX "platform_setting_history_key_version_key"
    ON "platform_setting_history"("key", "version");

-- One pending email change per user.
CREATE UNIQUE INDEX "email_change_requests_one_pending_per_user"
    ON "email_change_requests"("user_id") WHERE "status" = 'PENDING';
