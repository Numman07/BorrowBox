# BorrowBox — seed data

Phase 2. Script: `apps/api/prisma/seed.ts`. Assets:
`apps/api/prisma/seed-assets/` (13 placeholder SVG images).

## Running it

```bash
npm run db:seed          # from the repo root (preferred), or
cd apps/api && npm run db:seed
```

The root command runs `node --import tsx apps/api/prisma/seed.ts`
(the `node --import tsx` loader avoids the extra IPC server that
`npx tsx` starts, which is blocked in some sandboxes). The seed
script itself loads the repo-root `.env` for any key missing from
the environment, so it works from a fresh shell even though npm
starts the process inside `apps/api`; explicit environment
variables (including CI overrides) always win. The API command
still runs through `prisma db seed` (configured in
`apps/api/package.json` as `node --import tsx prisma/seed.ts`).

## Idempotency and repair

Running the seed repeatedly creates **no duplicates**. Every row uses
a stable key:

- categories by `slug`, users by `email`, listings by `slug`;
- bookings, booking events, messages, notifications, disputes,
  reports, attachments and audit logs by fixed UUIDs;
- handovers, return records and conversations by `bookingId`;
- reviews by `(reviewerId, bookingId)`.

The upserts also **correct** previously seeded demo rows: a
booking's `ownerId` is re-derived from its listing on every run,
the attachment's target is re-pointed at the actual report UUID
with the real file metadata, and the booking timeline fields are
re-written. Re-running the seed therefore repairs the old seed's
defects (wrong owner on the cancelled grammar-workbook booking,
out-of-order dates, duplicated completion events) without a
destructive reset — the migration history is never rewritten.

Event repair runs in a serializable transaction. It accepts the original
40-event layout and the current 38-event layout. It checks the demo IDs,
booking, actor, event type, transition and absence of notes before writing.
The original layout retains its surviving IDs. Only the two redundant
demo confirmations (IDs ending in 21 and 28) are removed. Timestamps are
refreshed on repeat runs. Events outside the reserved IDs are untouched.
An unexpected event in a reserved slot stops the event transaction.
Other seed operations run separately.

Verified live: two consecutive runs leave the counts unchanged
(see "Seeded counts" below). The seed also uses dates relative to
today (e.g. "3 days from now, noon UTC"), so it stays valid whenever
it is run. All seed timestamps form **one consistent UTC timeline**:
a booking's `createdAt` is its request time, and every event,
approval, handover and return is stamped at or after it; each
status transition is recorded by exactly one event, and a
booking's last event matches its current status (checked by a
test, not just by counting rows).

## Safety guards

The seed refuses to run unless it is clearly in a local
development or isolated test context:

- `NODE_ENV` must be `development` or `test` — production, a
  missing `NODE_ENV`, or any other value refuses.
- `DATABASE_URL` must name a local host and the database
  `borrowbox` (development) or `borrowbox_test` (tests) — a remote
  host or any other database refuses.

```
Refusing to seed in production (NODE_ENV=production).
```

Demo accounts must never be created in production. The guards are
covered by tests.

Collision safety: if a demo email already belongs to a real user,
the seed compares the supplied demo password against the stored
hash and **refuses rather than resetting the password**; a listing
slug owned by someone else likewise refuses instead of taking the
listing over. Demo users are created only when their email is
absent.

## Demo users (synthetic, local-only)

| Name          | Email                         | Area                   | Password       |
| ------------- | ----------------------------- | ---------------------- | -------------- |
| Ayesha Rahman | `ayesha.demo@borrowbox.local` | Dhanmondi, Dhaka       | `DemoPass123!` |
| Tanvir Hasan  | `tanvir.demo@borrowbox.local` | Agrabad, Chattogram    | `DemoPass123!` |
| Nusrat Jahan  | `nusrat.demo@borrowbox.local` | Rangpur Sadar, Rangpur | `DemoPass123!` |

All three are role `USER`, status `ACTIVE`, with a profile (bio,
approximate area, preferred contact IN_APP, timezone Asia/Dhaka)
and a verified email (`emailVerifiedAt` set). Passwords are hashed
with bcrypt (cost 12) at seed time — the plaintext above is the
demo login for local development only. These are synthetic people;
the `.local` domain guarantees the addresses cannot collide with
real users.

## Categories (8)

Books, Electronics, Tools, Sports & Outdoors, Home & Kitchen,
Photography, Study & Office, Other.

## Listings (12)

All `PUBLISHED`, each with one placeholder image:

| Listing                        | Category          | Owner  | Mode / fee |
| ------------------------------ | ----------------- | ------ | ---------- |
| Introductory Physics Textbook  | Books             | Ayesha | FREE       |
| Canon EOS 2000D DSLR           | Photography       | Ayesha | FEE ৳300   |
| Scientific Calculator fx-991ES | Study & Office    | Ayesha | FREE       |
| Portable Bluetooth Speaker     | Electronics       | Ayesha | FEE ৳150   |
| Cordless Power Drill 20V       | Tools             | Tanvir | FEE ৳200   |
| Camping Tent (4-person)        | Sports & Outdoors | Tanvir | FEE ৳400   |
| Badminton Racket Set           | Sports & Outdoors | Tanvir | FREE       |
| Soldering Iron Kit             | Tools             | Tanvir | FREE       |
| Rice Cooker 1.8L               | Home & Kitchen    | Nusrat | FREE       |
| Camera Tripod Stand            | Photography       | Nusrat | FREE       |
| English Grammar Workbook Set   | Books             | Nusrat | FREE       |
| Board Game Collection          | Other             | Nusrat | FREE       |

## Bookings (11) — one per listing, all 10 statuses

Every booking state in the §14 state machine is represented, and
each booking has a consistent event history:

| Listing               | Status           | Parties         |
| --------------------- | ---------------- | --------------- |
| Cordless Power Drill  | PENDING          | Ayesha ← Tanvir |
| Canon EOS 2000D       | APPROVED         | Tanvir ← Ayesha |
| Camping Tent          | READY_FOR_PICKUP | Nusrat ← Tanvir |
| Physics Textbook      | ACTIVE           | Tanvir ← Ayesha |
| Rice Cooker           | RETURN_REQUESTED | Ayesha ← Nusrat |
| Scientific Calculator | COMPLETED        | Nusrat ← Ayesha |
| Camera Tripod         | COMPLETED        | Tanvir ← Nusrat |
| Badminton Set         | REJECTED         | Ayesha ← Tanvir |
| Grammar Workbooks     | CANCELLED        | Tanvir ← Nusrat |
| Soldering Iron Kit    | EXPIRED          | Nusrat ← Tanvir |
| Bluetooth Speaker     | DISPUTED         | Nusrat ← Ayesha |

One booking per listing, so the seed never trips the overlap
exclusion constraint. A booking's `ownerId` is always derived from
its listing — never written by hand. Supporting records follow from
the states: 38 booking events (including a system-actor EXPIRED
event), 6 handovers, 3 return records, 2 conversations with 5
messages, 4 reviews (all APPROVED), 4 notifications, 1 open dispute
(speaker, cracked casing), 1 open report (soldering iron wattage
mismatch), 1 attachment (report evidence), 1 audit log entry.

## Placeholder images

`apps/api/prisma/seed-assets/` holds 13 SVG files (800×600,
category colour, item title, "BorrowBox seed placeholder" text).
They stand in for real photos until Phase 4 builds upload storage.
They are local assets, committed with the seed — no external URLs,
no hotlinking, no licensing questions.

## Seeded counts

After a seed run against an empty migrated database:

| Table               | Rows |
| ------------------- | ---- |
| users               | 3    |
| categories          | 8    |
| listings            | 12   |
| listing_images      | 12   |
| availability_blocks | 2    |
| bookings            | 11   |
| booking_events      | 38   |
| handovers           | 6    |
| return_records      | 3    |
| conversations       | 2    |
| messages            | 5    |
| notifications       | 4    |
| reviews             | 4    |
| disputes            | 1    |
| reports             | 1    |
| attachments         | 1    |
| audit_logs          | 1    |

## Tests

`apps/api/test/db/database-seed.spec.ts` runs the seed twice
against the isolated test database and asserts the counts are
identical after each run, that `NODE_ENV=production` and a missing
`NODE_ENV` refuse, that a non-local database URL refuses, and that
the seeded data passes the three integrity checks (no mismatched
owners, no out-of-order dates, no repeated transition) with every
booking's last event matching its current status. Seed idempotency
and data integrity are therefore checked on every
`npm run test:db`.
