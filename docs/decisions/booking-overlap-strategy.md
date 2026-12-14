# Booking overlap strategy

Status: accepted (Phase 2, 2026-12-12)

## Problem

A listing is a single physical item (blueprint §5.2: MVP quantity is
always 1). Two borrowers must never hold confirmed bookings for the
same listing on overlapping dates. The check must be enforced by the
database itself — not by the frontend, not by a sequential application
check — because two owners/borrowers can act at the same time, and
the Phase 5 booking service will be written on top of whatever the
database guarantees.

## Decision

A PostgreSQL **exclusion constraint** over a generated half-open
range column:

```sql
-- bookings.period is a generated column:
"period" tstzrange GENERATED ALWAYS AS
  (tstzrange("start_at", "end_at", '[)')) STORED

-- the constraint (migration 20261212154142_init):
ALTER TABLE "bookings"
  ADD CONSTRAINT "bookings_no_overlapping_confirmed"
  EXCLUDE USING gist ("listing_id" WITH =, "period" WITH &&)
  WHERE ("status" IN
    ('APPROVED', 'READY_FOR_PICKUP', 'ACTIVE', 'RETURN_REQUESTED', 'DISPUTED'));
```

It needs the `btree_gist` extension (for `listing_id WITH =` inside a
GiST index) and `citext` (for case-insensitive email). Both are
trusted extensions, installed by the database owner with
`CREATE EXTENSION IF NOT EXISTS` in the migration — no superuser or
CREATEDB privilege is required.

## Why this shape

- **Half-open intervals `[startAt, endAt)`.** A booking that ends at
  noon does not overlap one that starts at noon. Adjacent bookings
  are allowed and are covered by a test.
- **Exclusion, not a trigger or a unique index.** A unique index
  cannot express "overlapping ranges". A trigger can, but it is
  custom code that can be dropped, disabled, or written with a
  race. The exclusion constraint is declarative, always on, and
  enforced inside the transaction that writes the row — two
  concurrent approvals cannot both commit.
- **Generated `period` column.** The range is derived from
  `startAt`/`endAt`, so it can never drift from them. It is `STORED`,
  so the GiST index reads it directly. Prisma declares it as
  `Unsupported("tstzrange")?` and ignores it in queries and
  migrations, so `prisma migrate diff` does not try to drop it.
- **A generated column also rejects reversed ranges for free.**
  `tstzrange(start, end)` with `start > end` raises
  `range lower bound must be less than or equal to range upper bound`
  (SQLSTATE 22000) before any CHECK runs. The
  `bookings_start_before_end` CHECK remains as defense-in-depth: it
  is what rejects the equal case (`startAt = endAt`, an empty but
  technically valid range). Both behaviours are covered by tests.

## Which statuses block dates

The `WHERE` clause lists the statuses that mean "this item is
spoken for":

| Status           | Blocks?             | Why                                                                                                                                                                                     |
| ---------------- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PENDING          | No                  | Several people may request the same dates; the owner picks one.                                                                                                                         |
| APPROVED         | Yes                 | The owner committed the item.                                                                                                                                                           |
| READY_FOR_PICKUP | Yes                 | Handover is imminent; the dates must stay held.                                                                                                                                         |
| ACTIVE           | Yes                 | The item is out with the borrower.                                                                                                                                                      |
| RETURN_REQUESTED | Yes                 | Still out — the return is requested, not completed. Returning to PENDING-like availability here would create a gap where the item is double-booked while still in the borrower's hands. |
| COMPLETED        | No                  | The item is back; the dates are free again.                                                                                                                                             |
| REJECTED         | No                  | The request was refused; it never held the item.                                                                                                                                        |
| CANCELLED        | No                  | The hold is released; dates are free again.                                                                                                                                             |
| EXPIRED          | No                  | The request lapsed without approval.                                                                                                                                                    |
| DISPUTED         | **Yes, while held** | See below.                                                                                                                                                                              |

### DISPUTED blocks dates only while the item is held

A dispute opened before the return (`returned_at IS NULL`) is an
unresolved conflict about an item that is out on loan. Until it
resolves to COMPLETED or CANCELLED, the item's whereabouts and
condition are contested, so the dates stay held. Releasing them
would let a second borrower book an item whose return is
uncertain.

A dispute opened after the return is different: the item is
physically back (`returned_at` is set), so the case must not
reacquire its old reservation. Since migration
`20261214230000_add_booking_returned_at`, the exclusion
constraint predicate is the confirmed statuses **and**
`returned_at IS NULL`, and every application date-blocking
query (overlap checks, availability, search, calendar, terms
lock) applies the same condition. This was an independent-
review regression: an early return was rebooked, the original
owner then disputed damage within 7 days, and the old
constraint made the dispute fail with a 500. Both orders and
the concurrent case are covered by tests, as is the database
rule that a live dispute still blocks and a post-return dispute
does not.

## What the constraint does not do

- **It does not validate availability blocks.** Availability blocks
  (owner is away, item under repair) are advisory in Phase 2; the
  booking service in Phase 5 checks them before approving. The
  exclusion constraint only arbitrates between bookings.
- **It assumes quantity 1.** `Listing.quantity` exists as a column
  (default 1) for a possible future multi-quantity feature, but the
  constraint treats every listing as a single item. A quantity-aware
  version would need a different mechanism (e.g. a per-day
  reservation count), and must revisit this decision.
- **It does not order approvals.** When two approvals race, exactly
  one wins; which one is decided by transaction commit order, not
  by request time. The Phase 5 service should surface a clear
  "those dates were just taken" error to the loser.

## Concurrency evidence

`apps/api/test/db/database-concurrency.spec.ts` runs the real race:
two independent `PrismaClient` instances (two separate connections)
each open a transaction, lock their booking row with
`SELECT ... FOR UPDATE`, then update it to APPROVED, started
concurrently with `Promise.allSettled`. Exactly one transaction
succeeds; the other fails with the exclusion constraint
(SQLSTATE 23P01, `bookings_no_overlapping_confirmed`). The database
is left with exactly one APPROVED and one PENDING booking. This test
passes in the Phase 2 suite (31 database tests).

## Fallback considered

If `btree_gist` were unavailable (it is available on PostgreSQL 16,
including managed offerings that allow trusted extensions), the
fallback would be transaction-level locking in the Phase 5 approval
service: lock the listing row (`SELECT ... FOR UPDATE` on the
listing), re-check for overlapping confirmed bookings inside the
same transaction, then approve — all under the listing lock so two
approvals serialise. That fallback is strictly weaker (it depends on
every writer taking the same lock) and is not needed here; it is
documented only so a future port to a database without exclusion
constraints knows what to build. The concurrency test's
`SELECT ... FOR UPDATE` on the booking row is retained in the test
as the mirror of the Phase 5 flow, but the exclusion constraint —
not the lock — is what decides the race.

## Consequences

- Any write that would create an overlapping confirmed booking
  fails at the database with SQLSTATE 23P01. Application code must
  translate that into a user-facing "dates unavailable" error; it
  must never be shown raw.
- Prisma surfaces CHECK (23514) and exclusion (23P01) failures as
  `PrismaClientUnknownRequestError` (not the `P2004` known error the
  docs suggest for CHECKs). The test helper
  `isConstraintViolation` in `test/db/db-test-utils.ts` accepts both
  shapes and requires the constraint name to match.
- Migrations that touch `bookings` must keep the generated column
  and the constraint in sync. `prisma migrate dev` will not
  regenerate them — they live in hand-edited migration SQL and are
  verified by `migrate status` + the database test suite.

## Related integrity: the booking-owner trigger

The overlap constraint says nothing about _who_ owns a booking.
That is a separate mechanism: the `bookings_listing_owner_match`
trigger (migration `20261212162335_...`, documented in
`docs/database/schema.md`) requires a booking's `owner_id` to equal
its listing's `owner_id`, and raises SQLSTATE 23514 otherwise. It
also blocks a disguised self-booking. The two mechanisms are
independent — one guards dates, the other guards ownership — and
each is covered by its own negative test.
