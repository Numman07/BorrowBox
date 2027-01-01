-- Known devices for new-device security alerts. Only a hash of
-- the fingerprint (browser/system + IP prefix) is stored.
CREATE TABLE "known_devices" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "fingerprint_hash" VARCHAR(64) NOT NULL,
    "device_summary" VARCHAR(100) NOT NULL,
    "ip_prefix" VARCHAR(64) NOT NULL,
    "first_seen_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "known_devices_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "known_devices_user_id_fingerprint_hash_key" ON "known_devices"("user_id", "fingerprint_hash");
CREATE INDEX "known_devices_user_id_idx" ON "known_devices"("user_id");

ALTER TABLE "known_devices" ADD CONSTRAINT "known_devices_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
