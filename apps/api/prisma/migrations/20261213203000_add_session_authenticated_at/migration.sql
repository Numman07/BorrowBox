-- Track when the user last proved their password in a session
-- chain (correction C). Existing sessions get NULL, which counts
-- as not recently authenticated for the admin role-change check.
ALTER TABLE "sessions" ADD COLUMN "authenticated_at" TIMESTAMPTZ(3);
