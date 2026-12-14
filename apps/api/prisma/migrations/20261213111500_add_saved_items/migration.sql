-- Phase 9: saved items (blueprint §7.2). One save per user per listing.
-- A save is the user's own data: it is deleted with the user and with
-- the listing (listings are soft-deleted in the app, so the cascade
-- only fires on a hard delete).
CREATE TABLE "saved_items" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "saved_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "saved_items_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "saved_items_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "listings"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "saved_items_user_id_listing_id_key" UNIQUE ("user_id", "listing_id")
);

CREATE INDEX "saved_items_user_id_idx" ON "saved_items"("user_id");
CREATE INDEX "saved_items_listing_id_idx" ON "saved_items"("listing_id");
