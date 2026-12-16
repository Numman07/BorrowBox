# BorrowBox — database schema

Final local review (14 Dec 2026). Source of truth:
`apps/api/prisma/schema.prisma` and
`apps/api/prisma/migrations/`. 35 tables (Phase 11–14 added email-change, MFA, settings, idempotency, support, notification-preference and analytics tables): the 18 Phase 2
entities plus the 4 Phase 3 auth tables (`sessions`,
`email_verification_tokens`, `password_reset_tokens`,
`account_deletion_requests`), the Phase 9 `saved_items`
table (one row per user per saved listing, unique
`(user_id, listing_id)`, both FKs `onDelete: Cascade`) and
`user_blocks` (composite primary key, self-block CHECK, both
FKs `onDelete: Cascade`).

Migrations (14, forward only, never rewritten):

| Migration                                                   | What it adds                                                                                                               |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `20261212154142_init`                                       | citext + btree_gist, all 18 entities, CHECKs, generated booking period, GiST exclusion `bookings_no_overlapping_confirmed` |
| `20261212162335_add_target_types_and_booking_owner_trigger` | REPORT/DISPUTE target types; booking-owner trigger                                                                         |
| `20261212170001_auth_sessions_and_tokens`                   | Session + token tables                                                                                                     |
| `20261213003000_add_listing_fulltext_index`                 | GIN `listings_title_description_fts_idx` (needs the `fullTextSearchPostgres` preview feature)                              |
| `20261213040000_add_pickup_reminder_dedup_index`            | Partial unique `notifications_one_pickup_reminder_per_booking`                                                             |
| `20261213051000_add_account_warning_notification_type`      | `ACCOUNT_WARNING` notification type                                                                                        |
| `20261213052000_add_category_target_type`                   | `CATEGORY` target type                                                                                                     |
| `20261213111500_add_saved_items`                            | `saved_items` table + unique index + FKs                                                                                   |
| `20261213135830_add_dispute_resolution_note`                | Staff-only `disputes.resolution_note`                                                                                      |
| `20261213203000_add_session_authenticated_at`               | `sessions.authenticated_at` for the recent-authentication check                                                            |
| `20261214010000_add_report_one_open_index`                  | Partial unique index: one open report per reporter per target                                                              |
| `20261214020000_add_report_updated_notification_type`       | `REPORT_UPDATED` notification type                                                                                         |
| `20261214030000_add_user_blocks`                            | `user_blocks` table + self-block CHECK + FKs                                                                               |
| `20261214040000_add_listing_deposit`                        | Informational `listings.deposit_amount` + non-negative CHECK                                                               |

## Conventions

- **PostgreSQL 16.** All primary keys are UUIDs (`uuid()` default).
  Externally exposed entities (every model here) use UUIDs, never
  sequential integers.
- **Timestamps are `timestamptz(3)`**, stored in UTC. Application
  code sends and receives UTC; display timezones (default
  `Asia/Dhaka` on the profile) are a presentation concern.
- **Table and column names are snake_case** in the database
  (`@@map` / `@map`); the Prisma Client API keeps camelCase.
- **`createdAt` / `updatedAt` on every mutable table.** `AuditLog`
  is append-only (no `updatedAt`, never updated or deleted by the
  app). `BookingEvent`, `ListingImage`, `Message`, `Notification`
  and `Attachment` are append-only records with `createdAt` only.
- **Bounded strings** (blueprint §13): displayName 50, title 100,
  description 3000, pickupArea 120, rules 1000, message body 2000,
  report description 2000, requestMessage 1000. Long free text
  (bio, comment, conditionNotes, includedAccessories, dispute
  description) is `Text`.

## Enums

| Enum                    | Values                                                                                                                                                                            |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `UserRole`              | `USER`, `MODERATOR`, `ADMIN` (Guest is unauthenticated, not a role; Lender/Borrower are behaviours of a `USER`)                                                                   |
| `AccountStatus`         | `ACTIVE`, `LIMITED`, `SUSPENDED`, `DELETION_PENDING`                                                                                                                              |
| `ContactMethod`         | `IN_APP`, `EMAIL`, `PHONE`                                                                                                                                                        |
| `ListingCondition`      | `NEW`, `LIKE_NEW`, `GOOD`, `FAIR`, `WORN`                                                                                                                                         |
| `ListingStatus`         | `DRAFT`, `PUBLISHED`, `PAUSED`, `ARCHIVED`, `UNDER_REVIEW`, `REMOVED`                                                                                                             |
| `LendingMode`           | `FREE`, `FEE`                                                                                                                                                                     |
| `BookingStatus`         | `PENDING`, `APPROVED`, `REJECTED`, `CANCELLED`, `READY_FOR_PICKUP`, `ACTIVE`, `RETURN_REQUESTED`, `COMPLETED`, `DISPUTED`, `EXPIRED`                                              |
| `BookingEventType`      | `REQUESTED`, `APPROVED`, `REJECTED`, `CANCELLED`, `READY_FOR_PICKUP`, `COLLECTED`, `RETURN_REQUESTED`, `RETURN_CONFIRMED`, `COMPLETED`, `DISPUTED`, `DISPUTE_RESOLVED`, `EXPIRED` |
| `NotificationType`      | `BOOKING_REQUESTED`, `BOOKING_APPROVED`, `BOOKING_REJECTED`, `PICKUP_REMINDER`, `RETURN_REQUESTED`, `BOOKING_COMPLETED`, `DISPUTE_UPDATED`                                        |
| `ReportReason`          | `SCAM_SUSPICION`, `UNSAFE_ITEM`, `INACCURATE_LISTING`, `HARASSMENT`, `PROHIBITED_ITEM`, `SUSPICIOUS_BEHAVIOUR`, `OTHER`                                                           |
| `ReportStatus`          | `OPEN`, `IN_REVIEW`, `ACTION_TAKEN`, `DISMISSED`                                                                                                                                  |
| `DisputeStatus`         | `OPEN`, `IN_REVIEW`, `RESOLVED`                                                                                                                                                   |
| `DisputeResolution`     | `RESOLVED_RETURNED`, `RESOLVED_COMPENSATION_OFF_PLATFORM`, `NO_VIOLATION`, `ACCOUNT_ACTION`, `UNRESOLVED` (null until resolved)                                                   |
| `ReviewStatus`          | `PENDING`, `APPROVED`, `REJECTED` (REJECTED = hidden by moderation; the row is retained)                                                                                          |
| `TargetType`            | `USER`, `LISTING`, `BOOKING`, `MESSAGE`, `REVIEW`, `REPORT`, `DISPUTE` (polymorphic targets, see below)                                                                           |
| `DeletionRequestStatus` | `PENDING`, `COMPLETED`, `CANCELLED` (Phase 3 — account deletion requests)                                                                                                         |

Booking statuses follow the §14 state machine. The database does
not enforce transition legality — the Phase 5 booking service
does (`apps/api/src/bookings/booking-policy.ts`), and it never
accepts an arbitrary status from a client. The state machine is: PENDING → APPROVED / REJECTED /
CANCELLED / EXPIRED; APPROVED → READY_FOR_PICKUP / CANCELLED /
DISPUTED; READY_FOR_PICKUP → ACTIVE / DISPUTED / CANCELLED; ACTIVE →
RETURN_REQUESTED / DISPUTED; RETURN_REQUESTED → COMPLETED /
DISPUTED; DISPUTED → COMPLETED / CANCELLED; COMPLETED →
DISPUTED within 7 days of the original return (a post-return
case). REJECTED, CANCELLED and EXPIRED are terminal.

## Entities

### User (`users`)

`id`, `email` (citext, unique — see below), `passwordHash`,
`displayName` (50), `role`, `status`, `emailVerifiedAt?`,
`createdAt`, `updatedAt`, `deletedAt?` (soft delete).

Relations: one `UserProfile`; listings owned; bookings owned and
borrowed; availability blocks created; booking events acted on;
messages sent; notifications; reviews written and received; reports
filed and assigned; disputes opened and resolved; attachments;
audit logs; sessions, email verification tokens, password reset
tokens and deletion requests (Phase 3, all Cascade on user delete).

### UserProfile (`user_profiles`)

`id`, `userId` (unique FK → users, Cascade), `bio?` (Text),
`avatarKey?`, `approximateArea?` (120 — never an exact address),
`preferredContact` (default IN_APP), `timezone` (default
`Asia/Dhaka`), `createdAt`, `updatedAt`. One profile per user,
enforced by the unique `userId`.

### Category (`categories`)

`id`, `name` (unique, 100), `slug` (unique, 100), `parentId?`
(self-reference, SetNull — deleting a parent does not delete its
children), `active` (default true — deactivation, not deletion),
`createdAt`, `updatedAt`. The 8 seed categories are top-level
(`parentId` null).

### Listing (`listings`)

`id`, `ownerId` (FK → users, Restrict), `categoryId` (FK →
categories, Restrict), `title` (100), `slug` (unique, 120),
`description` (3000), `condition`, `lendingMode` (default FREE),
`optionalFee?` (Decimal(10,2), non-negative), `feeCurrency`
(VarChar(3), default `BDT` — blueprint §13 requires the currency
to be explicit; BorrowBox is Bangladesh-first),
`brand?`/`model?` (100 each), `replacementValue?`
(Decimal(12,2), private — never shown publicly),
`includedAccessories?` (Text), `quantity` (Int, default 1),
`pickupArea` (120 — approximate area, never an exact address),
`rules?` (1000), `status` (default DRAFT), `publishedAt?`,
`createdAt`, `updatedAt`, `deletedAt?` (soft delete).

`quantity` is always 1 in the MVP (blueprint §5.2). It exists as a
column so a future multi-quantity feature does not need a schema
change; the booking-overlap exclusion constraint assumes quantity
1 (see `docs/decisions/booking-overlap-strategy.md`).

### ListingImage (`listing_images`)

`id`, `listingId` (FK, Cascade), `storageKey`, `altText?` (200),
`sortOrder` (default 0, non-negative), `createdAt`. No
`updatedAt`: images are immutable records; replacing one means
creating a new row. Photo rules (JPEG/PNG/WebP, ≤5 MB, ≤8 per
listing, EXIF stripped, random storage names) are enforced by the
Phase 4 upload service, not the schema.

### AvailabilityBlock (`availability_blocks`)

`id`, `listingId` (FK, Cascade), `startAt`, `endAt`,
`reason?` (500), `createdById?` (FK → users, SetNull),
`createdAt`, `updatedAt`. Blocks are advisory in Phase 2; the
Phase 5 booking service checks them on request and before
approving (409 `AVAILABILITY_CONFLICT` when blocked).

### Booking (`bookings`)

`id`, `listingId` / `ownerId` / `borrowerId` (all FKs, Restrict —
history is preserved), `startAt`, `endAt`, `period` (generated
`tstzrange`, see below), `status` (default PENDING),
`requestMessage?` (1000), `approvedAt?`, `cancelledAt?`,
`completedAt?`, `returnedAt?` (immutable physical-return
marker; a DISPUTED booking with `returnedAt` set is a
post-return case and does not block dates), `createdAt`,
`updatedAt`.

`period` is `tstzrange(start_at, end_at, '[)') GENERATED ALWAYS
... STORED`. It is the half-open interval the overlap exclusion
constraint works on. Prisma declares it as
`Unsupported("tstzrange")?` and ignores it. A reversed range
(`startAt > endAt`) cannot even be stored — `tstzrange()` raises
before the CHECK runs; the `bookings_start_before_end` CHECK is
what rejects the equal case (an empty but valid range).

Relations: many `BookingEvent`s; at most one `Handover`, one
`ReturnRecord`, one `Conversation` (unique `bookingId` each);
many `Review`s and `Dispute`s.

### BookingEvent (`booking_events`)

`id`, `bookingId` (FK, Cascade), `actorId?` (FK → users, SetNull —
null when the actor is the system, e.g. EXPIRED by timeout),
`eventType`, `fromStatus?`, `toStatus?`, `note?` (Text),
`createdAt`. One event per state transition, written in the same
transaction as the transition itself (blueprint §14).

### Handover (`handovers`)

`id`, `bookingId` (unique FK, Cascade), `ownerConfirmedAt?`,
`borrowerConfirmedAt?`, `conditionNotes?` (Text), `createdAt`,
`updatedAt`. One per booking. Both confirmations are separate
nullable timestamps so a one-sided confirmation is representable.

### ReturnRecord (`return_records`)

`id`, `bookingId` (unique FK, Cascade), `borrowerRequestedAt?`,
`ownerConfirmedAt?`, `conditionNotes?` (Text), `createdAt`,
`updatedAt`. One per booking.

### Conversation (`conversations`)

`id`, `bookingId` (unique FK, Cascade), `createdAt`, `updatedAt`
(list ordering). One per booking; messages are scoped to a booking
(blueprint §5.6).

### Message (`messages`)

`id`, `conversationId` (FK, Cascade), `senderId` (FK → users,
Restrict), `body` (2000), `readAt?`, `createdAt`.

### Notification (`notifications`)

`id`, `userId` (FK, Cascade), `type`, `title` (200),
`body` (1000), `targetType`, `targetId` (UUID),
`readAt?`, `createdAt`.

### Review (`reviews`)

`id`, `bookingId` / `reviewerId` / `revieweeId` (all FKs,
Restrict), `rating` (Int, CHECK 1–5), `comment?` (Text),
`status` (default PENDING), `createdAt`, `updatedAt`.
`@@unique([reviewerId, bookingId])`: one review per reviewer per
booking. The other participant may still review — the uniqueness
is per reviewer, not per booking.

### Report (`reports`)

`id`, `reporterId` (FK → users, Restrict), `targetType`,
`targetId` (UUID), `reason`, `description` (2000, required),
`status` (default OPEN), `assignedToId?` (FK → users, SetNull),
`createdAt`, `updatedAt`.

### Dispute (`disputes`)

`id`, `bookingId` (FK, Restrict), `openedById` (FK → users,
Restrict), `reason` (500, required), `description?` (Text),
`status` (default OPEN), `resolution?` (null until resolved),
`resolvedById?` (FK → users, SetNull), `resolvedAt?`,
`createdAt`, `updatedAt`.

### Attachment (`attachments`)

`id`, `uploaderId` (FK → users, Restrict), `targetType`,
`targetId` (UUID), `storageKey`, `mimeType` (127),
`sizeBytes` (non-negative), `createdAt`. Evidence attached to a
report or dispute (blueprint §5.8).

### AuditLog (`audit_logs`)

`id`, `actorId?` (FK → users, SetNull — the log survives actor
deletion), `action` (100), `targetType`, `targetId` (UUID),
`metadataJson?` (Json), `createdAt`. Append-only: no `updatedAt`,
never updated or deleted by the application.

### Session (`sessions`) — Phase 3

`id`, `userId` (FK → users, Cascade), `tokenHash` (unique, 64 —
SHA-256 of the 32-byte session token), `csrfTokenHash` (64),
`userAgent?` (512), `ipAddress?` (45), `createdAt`, `expiresAt`,
`lastUsedAt?`, `revokedAt?`. Index on `[userId, createdAt]`. A row
is valid only while unrevoked, unexpired and the user is ACTIVE.
See `docs/decisions/auth-sessions.md`.

### EmailVerificationToken (`email_verification_tokens`) — Phase 3

`id`, `userId` (FK → users, Cascade), `tokenHash` (unique, 64 —
SHA-256 of the 32-byte token), `expiresAt` (24h), `usedAt?`,
`createdAt`. Index on `[userId]`. Single-use: `usedAt` is set when
the token is redeemed, and a new token invalidates previous unused
ones.

### PasswordResetToken (`password_reset_tokens`) — Phase 3

`id`, `userId` (FK → users, Cascade), `tokenHash` (unique, 64),
`expiresAt` (1h), `usedAt?`, `createdAt`. Index on `[userId]`.
Single-use, same rules as verification tokens. Resetting revokes
all sessions.

### AccountDeletionRequest (`account_deletion_requests`) — Phase 3

`id`, `userId` (FK → users, Cascade), `reason?` (500), `status`
(`DeletionRequestStatus`, default PENDING), `requestedAt`,
`resolvedAt?`, `resolvedById?` (FK → users, SetNull). Indexes on
`[userId]` and `[status, requestedAt]`. Records the request only —
actual erasure is a later admin process.

## Constraints (database-level)

Enforced in `prisma/migrations/20261212154142_init/migration.sql`
— Prisma cannot express CHECK or exclusion constraints, so they
live as hand-written SQL in the migration (see
`docs/database/migrations.md` for the editing workflow).

| Constraint                                  | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users.email` unique + citext               | Email unique, case-insensitive: `Test@Example.com` and `test@example.com` are the same account.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `user_profiles.user_id` unique              | One profile per user.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `categories.name`, `categories.slug` unique | Category names and slugs are unique.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `listings.slug` unique                      | Listing slugs are unique (public URLs).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `reviews_rating_1_to_5`                     | `rating BETWEEN 1 AND 5`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `reviews @@unique([reviewerId, bookingId])` | One review per reviewer per booking.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `reviews_no_self_review`                    | `reviewerId <> revieweeId`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `bookings_start_before_end`                 | `startAt < endAt` (equal case; reversed case is rejected earlier by the generated range).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `availability_blocks_start_before_end`      | `startAt < endAt`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `bookings_owner_differs_from_borrower`      | `ownerId <> borrowerId`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `handovers.booking_id` unique               | One handover per booking.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `return_records.booking_id` unique          | One return record per booking.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `conversations.booking_id` unique           | One conversation per booking.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `listings_optional_fee_non_negative`        | `optionalFee >= 0` when set.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `listings_replacement_value_non_negative`   | `replacementValue >= 0` when set.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `listings_quantity_at_least_one`            | `quantity >= 1`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `attachments_size_non_negative`             | `sizeBytes >= 0`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `listing_images_sort_order_non_negative`    | `sortOrder >= 0`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `bookings_no_overlapping_confirmed`         | Exclusion constraint (GiST + btree_gist) over `listing_id` + generated `period` range, for statuses APPROVED, READY_FOR_PICKUP, ACTIVE, RETURN_REQUESTED, DISPUTED. Full design: `docs/decisions/booking-overlap-strategy.md`.                                                                                                                                                                                                                                                                                                                                                                                   |
| `bookings_listing_owner_match` (trigger)    | `BEFORE INSERT OR UPDATE OF listing_id, owner_id` trigger: the booking's `owner_id` must equal its listing's `owner_id`. A missing listing is left to the foreign key (`bookings_listing_id_fkey`, P2003); the trigger only fires when the listing exists and the owner differs, which also blocks a disguised self-booking (listing owner smuggled in as borrower while another user is named owner). Raises SQLSTATE `23514` with message `booking owner does not match listing owner`. A CHECK constraint cannot reference another table, which is why this is a trigger — see `docs/database/migrations.md`. |

## Deletion behaviour

- **Cascade:** UserProfile, ListingImage, AvailabilityBlock,
  BookingEvent, Handover, ReturnRecord, Conversation, Message and
  Notification go away with their parent. Deleting a booking
  cascades to its events, handover, return record and conversation
  (and thereby its messages) — but a booking with history is
  normally never deleted.
- **Restrict:** Listing (owner/category), Booking (listing/owner/
  borrower), Message sender, Review (booking/reviewer/reviewee),
  Report reporter, Dispute (booking/opener), Attachment uploader.
  History is preserved: you cannot hard-delete a user or listing
  that has bookings, reviews or reports.
- **SetNull:** Category parent, AvailabilityBlock creator,
  BookingEvent actor, Report assignee, Dispute resolver, AuditLog
  actor. The record survives; the link is cleared.
- **Soft deletion:** `User.deletedAt` and `Listing.deletedAt`
  (blueprint §6.2). A deleted account's bookings, reviews and audit
  history are preserved. A listing with bookings is never
  hard-deleted — it is archived/hidden instead. `Category.active`
  is the equivalent flag for categories.

## Indexes

Blueprint-required, plus foreign-key and lookup indexes:

- Listings: `(status, categoryId, createdAt)`, `(ownerId, status)`,
  `(categoryId, createdAt)` — the composite cannot serve a
  category-only lookup (leading column is `status`), so the third
  index exists for browsing a category without a status filter.
- Bookings: `(listingId, status, startAt, endAt)`,
  `(borrowerId, createdAt)`, `(ownerId, createdAt)`.
- Messages: `(conversationId, createdAt)`, `(senderId)`.
- Notifications: `(userId, readAt, createdAt)`,
  `(targetType, targetId)`.
- Reports: `(status, createdAt)`, `(reporterId)`,
  `(assignedToId)`, `(targetType, targetId)`.
- Categories: `(parentId)`. ListingImages: `(listingId)`.
  AvailabilityBlocks: `(listingId)`, `(createdById)`.
  BookingEvents: `(bookingId)`, `(actorId)`. Reviews:
  `(bookingId)`, `(reviewerId)`, `(revieweeId)`. Disputes:
  `(bookingId)`, `(openedById)`, `(resolvedById)`. Attachments:
  `(uploaderId)`, `(targetType, targetId)`. AuditLogs:
  `(actorId)`, `(targetType, targetId)`, `(createdAt)`.

No duplicate indexes: the `@@unique` constraints already index
their columns, so no separate index duplicates them.

## Polymorphic targets — integrity

`Notification`, `Report`, `Attachment` and `AuditLog` point at
different kinds of rows through `(targetType, targetId)`. A
relational database cannot put a foreign key on a column whose
target table varies, so there is deliberately no DB-level FK here.
`TargetType` includes `REPORT` and `DISPUTE` so evidence
attachments can target a report or a dispute (the seed's report
evidence attachment targets the actual report UUID, with its real
file MIME type and byte size). User photo uploads remain restricted
by the blueprint (JPEG/PNG/WebP only, ≤5 MB, ≤8 per listing, EXIF
stripped); the seed's SVG placeholders are not user uploads.
Integrity is maintained by the application layer:

1. Every write that creates one of these rows must set `targetType`
   to the enum value matching the row `targetId` refers to, and
   must verify that row exists first (in the same transaction).
2. `targetId` is always a UUID of the target row — never a slug or
   an external identifier.
3. Deleting a target row does not cascade to these rows (there is
   nothing to cascade from). Listings and users are soft-deleted,
   so their notifications/reports/attachments stay valid.
   Bookings are never hard-deleted while they have history.
4. The `(targetType, targetId)` indexes exist so moderation and
   audit lookups ("everything about this listing") stay fast.
5. Tests in `apps/api/test/db/` cover the FK-backed relations;
   polymorphic integrity is a Phase 8 (admin) concern to verify
   with service-level tests when those writers exist.

## Retention rules

BorrowBox is a local-first MVP with no hosted deployment yet, so
retention is enforced by the application rules below rather than
by scheduled deletion jobs. When the app is deployed, the owner
must turn these periods into scheduled jobs (or a documented
manual process) before real user data accumulates — the periods
are the policy, the automation is deployment work.

| Data                                                             | Retention                                                                            | Mechanism today                                                                                                                                                                            |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Sessions                                                         | Until expiry (`SESSION_TTL_DAYS`, default 7 days) or revocation                      | Expired/revoked rows are rejected at the guard; rows are not yet purged                                                                                                                    |
| Email verification tokens                                        | 24 hours, single-use                                                                 | Expired/used tokens are rejected; rows are not yet purged                                                                                                                                  |
| Password reset tokens                                            | 1 hour, single-use                                                                   | Expired/used tokens are rejected; rows are not yet purged                                                                                                                                  |
| Booking history (bookings, events, handovers, returns, disputes) | Kept while the account exists — it is the accountability record                      | Never hard-deleted by the app; listing/user soft-delete preserves it                                                                                                                       |
| Messages                                                         | Kept while the booking exists                                                        | No message deletion endpoint                                                                                                                                                               |
| Reports and evidence                                             | Kept for moderation history                                                          | Evidence has no delete endpoint; report rows are never deleted by the app                                                                                                                  |
| Audit log                                                        | Kept indefinitely                                                                    | Rows are never updated or deleted by the app                                                                                                                                               |
| Notifications                                                    | Kept until the account is erased                                                     | Read state only; no purge yet                                                                                                                                                              |
| Account deletion                                                 | Request → `DELETION_PENDING` + all sessions revoked immediately                      | Erasure/anonymisation is a later owner/admin process (see `docs/auth/profiles.md`); it must anonymise the profile and email while preserving booking/audit history with the actor detached |
| Uploaded images                                                  | Listing images deleted with the image/listing; evidence kept with its booking/report | File removal on image delete; orphaned files from interrupted uploads are possible and should be swept at deployment                                                                       |
| Local mail outbox                                                | Development only, refused in production                                              | JSON files under the outbox directory; delete manually                                                                                                                                     |
| Access logs                                                      | Operator's log retention                                                             | Structured lines contain requestId/method/path/status/duration only — no bodies, cookies or query strings                                                                                  |

Legal review of these periods is still outstanding (the legal
pages are drafts), so treat the table as the engineering policy
to be confirmed by the owner, not as legal advice.
