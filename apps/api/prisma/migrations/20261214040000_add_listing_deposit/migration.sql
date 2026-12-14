-- Optional informational deposit (blueprint §4.2). BorrowBox
-- never holds money; this is display-only terms information.
ALTER TABLE "listings" ADD COLUMN "deposit_amount" DECIMAL(10,2);
ALTER TABLE "listings" ADD CONSTRAINT "listings_deposit_amount_nonnegative"
    CHECK ("deposit_amount" IS NULL OR "deposit_amount" >= 0);
