-- Phase 11-14 local completion (forward migration only; the
-- 15 reviewed migrations are unchanged).
-- Security: loopback defaults are application config; here we
-- add the booking agreement snapshot, tamper-evident audit
-- hash chain columns, email change, admin MFA, platform
-- settings, deletion holds, idempotency, support tickets,
-- notification email preferences/delivery tracking, evidence
-- removal markers and minimal first-party analytics.

ALTER TYPE "DeletionRequestStatus" ADD VALUE IF NOT EXISTS 'ON_HOLD';

CREATE TYPE "EmailChangeStatus" AS ENUM ('PENDING', 'COMPLETED', 'CANCELLED', 'SUPERSEDED');
CREATE TYPE "SupportTicketStatus" AS ENUM ('OPEN', 'WAITING_MEMBER', 'WAITING_STAFF', 'RESOLVED', 'CLOSED');

ALTER TABLE "sessions" ADD COLUMN "mfa_verified_at" TIMESTAMPTZ(3);

ALTER TABLE "account_deletion_requests"
  ADD COLUMN "hold_reason" VARCHAR(500),
  ADD COLUMN "reviewed_at" TIMESTAMPTZ(3),
  ADD COLUMN "completion_note" VARCHAR(500);

ALTER TABLE "bookings"
  ADD COLUMN "agreement_snapshot" JSONB,
  ADD COLUMN "agreement_captured_at" TIMESTAMPTZ(3);

ALTER TABLE "notifications"
  ADD COLUMN "email_sent_at" TIMESTAMPTZ(3),
  ADD COLUMN "email_attempts" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "audit_logs"
  ADD COLUMN "prev_hash" VARCHAR(64),
  ADD COLUMN "entry_hash" VARCHAR(64),
  ADD COLUMN "request_id" VARCHAR(64);
CREATE UNIQUE INDEX "audit_logs_entry_hash_key" ON "audit_logs"("entry_hash");

ALTER TABLE "attachments"
  ADD COLUMN "removed_at" TIMESTAMPTZ(3),
  ADD COLUMN "removed_by_id" UUID,
  ADD COLUMN "removal_reason" VARCHAR(500);

CREATE TABLE "email_change_requests" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "new_email" CITEXT NOT NULL,
  "token_hash" VARCHAR(64) NOT NULL,
  "status" "EmailChangeStatus" NOT NULL DEFAULT 'PENDING',
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  "used_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "email_change_requests_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "email_change_requests_token_hash_key" ON "email_change_requests"("token_hash");
CREATE INDEX "email_change_requests_user_id_status_idx" ON "email_change_requests"("user_id", "status");
CREATE INDEX "email_change_requests_new_email_status_idx" ON "email_change_requests"("new_email", "status");
ALTER TABLE "email_change_requests" ADD CONSTRAINT "email_change_requests_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "mfa_credentials" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "secret_ciphertext" TEXT NOT NULL,
  "confirmed_at" TIMESTAMPTZ(3),
  "last_used_step" BIGINT,
  "failed_attempts" INTEGER NOT NULL DEFAULT 0,
  "locked_until" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "mfa_credentials_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "mfa_credentials_user_id_key" ON "mfa_credentials"("user_id");
ALTER TABLE "mfa_credentials" ADD CONSTRAINT "mfa_credentials_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "mfa_recovery_codes" (
  "id" UUID NOT NULL,
  "credential_id" UUID NOT NULL,
  "code_hash" VARCHAR(64) NOT NULL,
  "used_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "mfa_recovery_codes_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "mfa_recovery_codes_code_hash_key" ON "mfa_recovery_codes"("code_hash");
CREATE INDEX "mfa_recovery_codes_credential_id_idx" ON "mfa_recovery_codes"("credential_id");
ALTER TABLE "mfa_recovery_codes" ADD CONSTRAINT "mfa_recovery_codes_credential_id_fkey"
  FOREIGN KEY ("credential_id") REFERENCES "mfa_credentials"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "platform_settings" (
  "key" VARCHAR(64) NOT NULL,
  "value" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "updated_by_id" UUID,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "platform_settings_pkey" PRIMARY KEY ("key")
);
ALTER TABLE "platform_settings" ADD CONSTRAINT "platform_settings_updated_by_id_fkey"
  FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "platform_setting_history" (
  "id" UUID NOT NULL,
  "key" VARCHAR(64) NOT NULL,
  "value" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "changed_by_id" UUID,
  "reason" VARCHAR(500) NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "platform_setting_history_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "platform_setting_history_key_version_idx" ON "platform_setting_history"("key", "version");
ALTER TABLE "platform_setting_history" ADD CONSTRAINT "platform_setting_history_key_fkey"
  FOREIGN KEY ("key") REFERENCES "platform_settings"("key") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "idempotency_records" (
  "id" UUID NOT NULL,
  "actor_id" UUID NOT NULL,
  "operation" VARCHAR(64) NOT NULL,
  "key" VARCHAR(128) NOT NULL,
  "request_hash" VARCHAR(64) NOT NULL,
  "response_json" JSONB NOT NULL,
  "status_code" INTEGER NOT NULL,
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "idempotency_records_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "idempotency_records_actor_id_operation_key_key" ON "idempotency_records"("actor_id", "operation", "key");
CREATE INDEX "idempotency_records_expires_at_idx" ON "idempotency_records"("expires_at");
ALTER TABLE "idempotency_records" ADD CONSTRAINT "idempotency_records_actor_id_fkey"
  FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "support_tickets" (
  "id" UUID NOT NULL,
  "member_id" UUID NOT NULL,
  "assignee_id" UUID,
  "subject" VARCHAR(150) NOT NULL,
  "category" VARCHAR(32) NOT NULL DEFAULT 'general',
  "status" "SupportTicketStatus" NOT NULL DEFAULT 'OPEN',
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "support_tickets_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "support_tickets_member_id_created_at_idx" ON "support_tickets"("member_id", "created_at");
CREATE INDEX "support_tickets_status_created_at_idx" ON "support_tickets"("status", "created_at");
ALTER TABLE "support_tickets" ADD CONSTRAINT "support_tickets_member_id_fkey"
  FOREIGN KEY ("member_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "support_tickets" ADD CONSTRAINT "support_tickets_assignee_id_fkey"
  FOREIGN KEY ("assignee_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "support_messages" (
  "id" UUID NOT NULL,
  "ticket_id" UUID NOT NULL,
  "author_id" UUID NOT NULL,
  "body" VARCHAR(4000) NOT NULL,
  "staff_only" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "support_messages_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "support_messages_ticket_id_created_at_idx" ON "support_messages"("ticket_id", "created_at");
ALTER TABLE "support_messages" ADD CONSTRAINT "support_messages_ticket_id_fkey"
  FOREIGN KEY ("ticket_id") REFERENCES "support_tickets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "support_messages" ADD CONSTRAINT "support_messages_author_id_fkey"
  FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "notification_preferences" (
  "user_id" UUID NOT NULL,
  "email_enabled" BOOLEAN NOT NULL DEFAULT false,
  "booking_emails" BOOLEAN NOT NULL DEFAULT true,
  "message_emails" BOOLEAN NOT NULL DEFAULT true,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "notification_preferences_pkey" PRIMARY KEY ("user_id")
);
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "analytics_events" (
  "id" UUID NOT NULL,
  "user_id" UUID,
  "type" VARCHAR(48) NOT NULL,
  "listing_id" UUID,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "analytics_events_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "analytics_events_type_created_at_idx" ON "analytics_events"("type", "created_at");
CREATE INDEX "analytics_events_listing_id_type_idx" ON "analytics_events"("listing_id", "type");
ALTER TABLE "analytics_events" ADD CONSTRAINT "analytics_events_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
