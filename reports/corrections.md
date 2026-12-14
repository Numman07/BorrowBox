# BorrowBox — correction log (independent review, 13 Dec 2026)

An independent review of the Phase 10 package
(`BorrowBox-Overnight-Review.zip`, SHA-256
`6efea2f22f009651da7079c3acd982d52373253d8670fbabf4a97c80235ef678`)
found the issues below. Every item was fixed in place in the
existing project: the approved architecture and all working
features are preserved, migrations are forward-only, no test was
skipped or weakened, nothing was pushed to GitHub and nothing was
deployed. This is **local verification only** — not independent
approval, not hosted CI, not a deployment and not a publication.

Base: Phase 10 commit `3511f21`. Corrections branch `corrections`,
commits `f14a4f5` (A1+A2), `35a2122` (A3), `35e90fa` (B),
`fb55838` (C), `c710e0f` (D), `a792846` (E), `1463d7b` (D4
follow-up found by the corrections screenshots).

## A1 — booking approval did not recheck the listing

**Root cause.** `approveBooking` checked listing visibility,
eligibility, status, time, availability and conflicts before the
approval transaction, then approved inside it. A listing removed,
paused or hidden between the check and the write was still
approved, and a listing-overlap read could race the write.

**Fix.** The approval transaction locks the listing row first,
then the booking row (one locking order everywhere), and rechecks
visibility (`PUBLISHED` and `deletedAt` null), owner/borrower
`ACTIVE`, future start, availability blocks and confirmed-booking
overlap inside the lock. `PAUSED` / `ARCHIVED` / `UNDER_REVIEW` /
`REMOVED` all refuse new approvals with 409
`LISTING_NOT_AVAILABLE`; the pending request stays `PENDING` and
expires naturally. `requestBooking` locks the listing first and
returns the existing booking for an identical retry (idempotent,
no second row/event/notification).
`listings.service.ts` `replaceAvailabilityBlocks` rechecks
confirmed bookings under the listing lock; `changeStatus` and
`deleteListing` recheck under lock; `admin.service.ts`
`moderateListing` takes the listing lock first (same order).

**Changed paths.** `apps/api/src/bookings/bookings.service.ts`,
`apps/api/src/listings/listings.service.ts`,
`apps/api/src/admin/admin.service.ts`,
`apps/api/test/bookings.e2e-spec.ts`,
`apps/api/test/handover.e2e-spec.ts`.

**Tests.** Removal/pause/hide → approve returns 409 with zero
`APPROVED` events, handovers and notifications; concurrent
hide-vs-approve and block-vs-approve leave exactly one
consistent outcome. Bookings + handover + admin specs 79/79 at
the time; re-verified in the full gates run (see Verification).

**Before / after.** Removal-before-approval: approved (200) →
409 `LISTING_NOT_AVAILABLE`, 0 side effects.

**Remaining risk.** If approval wins the race, a later hide still
lands afterwards (listing `PUBLISHED` or `UNDER_REVIEW`); the
test asserts both branches are consistent, but an owner hiding a
listing a moment after approval is still a live listing until
the hide is noticed. No change to the blueprint was requested.

## A2 — repeated and competing booking transitions were unsafe

**Root cause.** Lifecycle transitions read the booking, then
wrote side effects, without a row lock or a conditional write:
two concurrent `readyForPickup` calls both fulfilled the booking
and wrote two events.

**Fix.** New `runTransition(...)` in `bookings.service.ts`:
load-for-actor first (404 stranger / action-specific 403
preserved), then one transaction — booking row `FOR UPDATE`,
re-read, expected-status check (409 `BOOKING_STATUS_INVALID`),
actor recheck, conditional `updateMany` asserting exactly one
affected row, side effects in the same transaction. Used by
reject / cancel / ready / confirm-pickup / request-return /
confirm-return. `expireStalePendingBookings` locks per row with
a conditional update and returns the actual expired count.
`rejectBooking` keeps its explicit actor check before its state
pre-checks (a borrower rejecting a `REJECTED` booking gets 403,
not 409).

**Changed paths.** Same files as A1 (one commit `f14a4f5`).

**Tests.** Duplicate requests, duplicate reject / cancel /
ready / pickup / return, reject-vs-approve, cancel-vs-approve,
cancel-vs-pickup, dispute-vs-return (dispute creation returns
201, so statuses `[201, 409]`), duplicate expiry sweeps summing
to 1.

**Before / after.** Duplicate `readyForPickup`: two fulfilled
events → exactly one event, second call 409.

**Remaining risk.** None known. Concurrency is proven only for
the tested pairs; a new transition added later must go through
`runTransition` or it reintroduces the race.

## A3 — dispute resolution restored bookings to a live state

**Root cause.** Resolving a dispute with finding
`NO_VIOLATION` restored the booking `DISPUTED → ACTIVE`,
contradicting the blueprint §14 rule that dispute outcomes are
terminal.

**Fix.** The finding and the booking outcome are now separate
choices. Resolving requires an explicit `bookingOutcome`:
`COMPLETED` or `CANCELLED`. `RESOLVED_RETURNED` /
`RESOLVED_COMPENSATION_OFF_PLATFORM` imply `COMPLETED`;
`ACCOUNT_ACTION` / `UNRESOLVED` imply `CANCELLED`;
`NO_VIOLATION` requires an explicit choice; a mismatch is 400.
The old restore path and `DISPUTE_STATE_UNKNOWN` are deleted;
`completedAt` / `cancelledAt` are set with the terminal status.
Forward migration `20261213135830_add_dispute_resolution_note`
adds staff-only `disputes.resolution_note`; the participant
event note is the generic summary, the audit keeps the staff
note. Admin UI, policy docs, user/admin guides and tests updated
together.

**Changed paths.** `apps/api/prisma/schema.prisma` (+ migration),
`apps/api/src/admin/dto/admin.dto.ts`, `apps/web/src/lib/api.ts`,
`apps/web/src/pages/AdminPage.tsx`,
`apps/web/src/pages/AdminPage.test.tsx`,
`apps/api/test/admin.e2e-spec.ts`, `e2e/admin.spec.ts`,
`e2e/full-journey.spec.ts`, `README.md`,
`docs/guides/admin-guide.md`, `docs/trust/admin.md`.

**Tests.** Every outcome, mismatched outcome → 400, repeated
and simultaneous resolution (second is 409
`DISPUTE_ALREADY_RESOLVED`); full journey now ends `COMPLETED`,
not Active.

**Before / after.** `NO_VIOLATION` resolution: booking back to
`ACTIVE` → booking terminal (`COMPLETED` or `CANCELLED`,
explicitly chosen).

**Remaining risk.** None known. Historical disputes resolved
before this fix keep the old outcome in the audit log; they are
not rewritten.

## B — report evidence and staff case handling were disconnected

**Root cause.** Report evidence upload existed as an API but had
no UI; staff had no case view or timeline for reports/disputes
(booking evidence was participant-only); admin queues discarded
pagination totals; the toast covered the booking submit button.

**Fix.** `reportsApi.uploadEvidence(reportId, file)`; the report
form uploads evidence after report creation (up to 8 photos,
per-file status, retry re-uploads only the failed file, never
re-creates the report). Staff case views `GET
/api/v1/admin/reports/:id` and `GET /api/v1/admin/disputes/:id`
(moderator/admin only) with target summary, booking timeline,
evidence links and the staff-only resolution note; case reads are
audited (`REPORT_VIEWED` / `DISPUTE_VIEWED`). Booking evidence
is reachable by staff through the explicitly authorized `GET
/api/v1/admin/bookings/:id/evidence/:attachmentId` (audited
`BOOKING_EVIDENCE_VIEWED`, `Cache-Control: private, no-store`);
the participant route stays participant-only. Admin queues
(reports, disputes, reviews, users, listings, audit) page with
per-queue Previous/Next and totals. Toasts moved bottom-right →
top-right.

**Changed paths.** `apps/api/src/admin/admin.controller.ts`,
`apps/api/src/admin/admin.module.ts`,
`apps/web/src/components/ReportForm.tsx`,
`apps/web/src/components/ReportForm.test.tsx`,
`apps/web/src/components/Toast.tsx`, `e2e/ux.spec.ts`
(case-view and pagination changes live in the admin service /
AdminPage changes of commits A3/C/E; see those sections).

**Tests.** Admin e2e case-view tests (staff routes 200 with
timeline/evidence, participant route 404 for staff, unrelated
users 403); new Playwright test proves the save toast never
covers the booking submit button and the button is really
clickable while the toast is visible (desktop + mobile).

**Before / after.** Report evidence: API-only → uploadable from
the report form with per-file retry. Staff case view: none →
audited case view with timeline and evidence. Toast: covers
submit → top-right, proven clickable.

**Remaining risk.** Evidence has no delete endpoint (pre-existing
limitation, unchanged).

## C — tokens, sessions, passwords, avatars, rate limits, CSP, test DB

**Root cause.** (1) Password-reset / email-verify token claiming
and session rotation were not atomic. (2) bcrypt truncates at 72
bytes but the DTOs allowed 128 characters. (3) No recent
re-authentication was required for admin role changes. (4)
Avatars were stored as original bytes with EXIF. (5) §12.4
image checks were inconsistent across upload paths. (6) No
§12.5 rate limits for search / uploads / reports. (7) CSP was
undocumented/disabled. (8) DB-mutating tests used the dev
`DATABASE_URL` by default.

**Fix.** Token consumption is a conditional `updateMany`
(`usedAt: null`, `expiresAt` in future) inside the transaction,
count must be 1; `forgotPassword` no longer logs the recipient
email or the raw provider error. Session rotation revokes +
creates in one transaction; a second concurrent rotation gets
null / 401. New `IsPasswordByteLength` validator
(`PASSWORD_MAX_BYTES = 72`) on register / reset / change-password
DTOs (73-byte ASCII → 400; 24 Bangla chars = 72 bytes accepted
and logs in; 25 chars = 75 bytes → 400); login verify unchanged.
Forward migration `20261213203000_add_session_authenticated_at`
adds nullable `sessions.authenticated_at`, set at login/register,
copied on rotation, NULL = stale. `updateUserRole` requires a
login within 15 minutes or 403 `REAUTH_REQUIRED`, and revokes
the target's sessions after any role change. `uploadAvatar` now
runs the shared `processListingImage` (sharp re-encode, EXIF/GPS
strip, dimension bounds) and discards the file if the DB upsert
fails; `declaredMatchesDetected(file, detected)` plus the
`UploadedImageFile` type enforce declared MIME/extension
agreement with the magic bytes on all four upload paths.
Rate limits: listing search 120/min/IP, uploads 60/min/IP,
report creation 10/min/IP. CSP: preview-only header in
`apps/web/vite.config.ts`, ADR `docs/decisions/security-headers.md`,
production template in the deployment guide; the API stays
CSP-free (JSON only), Swagger UI CSP-free (docs-only).
Test DB guards: `createAuthTestApp` routes to `borrowbox_test`,
`assertDisposableTestDatabase` refuses anything else, and
`apps/api/test/setup-test-env.ts` (Jest `setupFiles`) resolves
and validates the test URL before any test file imports
`AppModule` — setting `DATABASE_URL` inside the app factory was
too late because `ConfigModule.forRoot` merges at import time.

**Changed paths.** `apps/api/src/auth/auth.service.ts`,
`apps/api/src/auth/dto/auth.dto.ts`,
`apps/api/src/auth/password-byte-length.validator.ts` (new),
`apps/api/src/auth/password.service.ts`,
`apps/api/src/auth/session.service.ts`,
`apps/api/src/storage/image-validation.ts`,
`apps/api/src/users/users.service.ts`,
`apps/api/src/users/users.controller.ts`,
`apps/api/src/users/avatar.spec.ts`,
`apps/api/src/users/dto/users.dto.ts`,
`apps/api/src/bookings/bookings.controller.ts`,
`apps/api/src/listings/listings.controller.ts`,
`apps/api/src/reports/reports.controller.ts`,
`apps/api/src/reports/reports.service.ts`,
`apps/api/test/auth-test-utils.ts`,
`apps/api/test/auth.e2e-spec.ts`,
`apps/api/test/listings.e2e-spec.ts`,
`apps/api/test/reports.e2e-spec.ts`,
`apps/api/test/setup-test-env.ts` (new),
`apps/api/test/test-database-guard.spec.ts` (new),
`apps/api/test/users.e2e-spec.ts`,
`apps/api/src/trust-dto.spec.ts`, `apps/api/jest.config.js`,
`apps/api/prisma/schema.prisma` (+ migration),
`apps/web/vite.config.ts`,
`docs/decisions/auth-sessions.md`,
`docs/decisions/security-headers.md` (new),
`docs/deployment.md`.

**Tests.** Duplicate refresh `[200, 401]` with exactly one
working session; duplicate reset token `[200, 400]` with exactly
one password working; duplicate verification token `[200, 400]`;
role change revokes target sessions (401 until re-login); stale
session (backdated 16 min) → 403 `REAUTH_REQUIRED`, fresh login
works; synthetic EXIF JPEG (Make `TestCamera`, GPS) stripped in
the served avatar; PNG named `.jpg` → 400 on avatar / listing /
report evidence; truncated PNG → 400; 121st search → 429 +
`Retry-After`, allowed after clear; 11th report → 429 then
allowed; guard unit tests refuse `borrowbox` /
`borrowbox_shadow` / `borrowbox_prod` / `postgres`.

**Before / after.** Token/session races: two uses could succeed
→ exactly one succeeds. Passwords: 128 chars accepted, silently
truncated at 72 bytes → 72-byte limit enforced with a 400.
Avatar EXIF: stored as uploaded → re-encoded, EXIF/GPS stripped.
Test DB: dev URL by default → `borrowbox_test` enforced before
any write.

**Remaining risk.** A SHA-256 pre-hash of passwords was rejected
(it breaks stored hashes); documented in `password.service.ts`
and the auth-sessions ADR. Rate limits are per-process. The
`deepmerge-ts` advisory `GHSA-ggr8-5vv4-36mx` remains (fixed in
8.0.0, needs a Prisma major-upgrade decision; not forced).

## D — test isolation, CI fixtures, save journey, mobile nav

**Root cause.** (1) The admin dashboard exact-count test failed
intermittently (23 vs 24) under parallel suites on a shared DB.
(2) CI fixture counts drifted (3/12/11 → 5/13/13) after the DB
suite + reseed. (3) `ux.spec:163` save locator matched 14
buttons (strict-mode failure). (4) Mobile 390px header squeezed,
nav wrapped / partly visible. (5) Manual browser contexts
defaulted to 1280×720, so mobile tests silently ran desktop-size.

**Fix.** API test scripts run Jest `--runInBand` (serial shared-DB
suites; true concurrency inside tests preserved); dashboard
exact-count assertion unrelaxed. New `e2e/global-setup.ts` +
`playwright.config.ts` set `DATABASE_URL`/`TEST_DATABASE_URL`
to the resolved validated test URL; global setup removes only
test-owned rows (non-demo `@borrowbox.local` users + dependents,
FK-safe), migrates, seeds twice, verifies the fixture by stable
identifiers (3 demo users, 12 listings owned by them, 11
bookings on those listings) — not by total counts, because the
DB suite's `owner@example.com` / `borrower@example.com`
fixtures and `book-1` persist and the seed preserves unrelated
rows. Seed is invoked directly (`node --import tsx
apps/api/prisma/seed.ts` with explicit env) because `prisma db
seed` reloads the root `.env` and seeds the dev DB. Save journey
waits for the detail URL + level-1 exact heading before Save
(`exact: true` — "Save" substring-matches "✓ Saved") and
confirms by title link + `href` after reload; same pattern in
the keyboard and report journeys. Mobile header compacted
(short "Profile" label on phones, dot-only API badge, nowrap
Log out, nav wraps instead of horizontal scroll). New
`e2e/context.ts` `projectContext(browser)` copies the project
viewport / isMobile / hasTouch / userAgent / deviceScaleFactor
into manual contexts; applied in admin / bookings /
communication / full-journey / handover / ux specs.

**Changed paths.** `apps/api/package.json`,
`apps/web/src/App.tsx`, `e2e/context.ts` (new),
`e2e/global-setup.ts` (new), `playwright.config.ts`,
`e2e/admin.spec.ts`, `e2e/bookings.spec.ts`,
`e2e/communication.spec.ts`, `e2e/full-journey.spec.ts`,
`e2e/handover.spec.ts`, `e2e/ux.spec.ts`, plus the E1 search
rewrite in `apps/api/src/listings/listings.service.ts` (its
tests and EXPLAIN evidence belong to E).

**Tests.** `e2e/ux.spec.ts` 15 passed, 1 skipped. Full journey
verifies the viewport on both manual contexts; mobile lifecycle
verifies the Pixel 7 viewport against
`test.info().project.use.viewport` (no hardcoded sizes). 19
`test.skip` platform filters total (18 original + the new
mobile-header one), each exercised on its intended project.

**Before / after.** Admin count: intermittent 23 vs 24 → serial
suites, exact count kept. Save journey: strict-mode failure →
pass. Mobile tests: silently desktop-size → real project
viewport. Note: the Pixel 7 viewport is 412×839, not 390px;
the review screenshots were 390px.

**D4 follow-up (found by reading the corrections screenshots,
commit `1463d7b`).** The first corrections screenshot of the
saved page at 390px showed the account row still overlapping:
the full "Notifications" word overflowed and covered the logo.
The D4 test only checked the mobile nav links, not the first
row, so it had passed. Fix: bell icon only below `sm` (the
link's `aria-label` keeps the name), "BorrowBox" wordmark
hidden below `sm` (logo "B" only). The mobile-header test now
asserts the whole account row (logo, bell, Profile, Log out,
API dot) does not overlap and stays inside the viewport, at the
Pixel 7 width and again at 390px in a manual context.
Verified: `e2e/ux.spec.ts` 15 passed / 1 skipped (all
projects), web 87/87; the 390px screenshot re-taken clean.

**Remaining risk.** Fixture verification is identifier-based by
design; total counts in a shared test DB are not asserted.

## E — indexed search, OpenAPI, paged messages, honest status claims

**Root cause.** (1) The search predicate
`to_tsvector(concat_ws(...))` did not match the GIN index
expression `to_tsvector('english', title || ' ' || description)`,
so the index was never used. (2) The OpenAPI document had 69
paths but all 28 schemas empty and zero operations declaring
security. (3) A message thread was read whole every 30 seconds.
(4) Status claims had to be checked against calling the build
deployed or independently approved.

**Fix.** `searchListings` rewritten to `$queryRaw` / `Prisma.sql`
with the exact indexed expression, `ts_rank` relevance, all
filters parameterized; ID-first then Prisma `findMany` with
`LISTING_INCLUDE`, reordered in memory. No migration was needed
(the index was already correct); a schema comment documents the
match. Enum columns need `::text` casts for raw string params.
`@nestjs/swagger` compiler plugin in `apps/api/nest-cli.json`
(`classValidatorShim: true, introspectComments: true`) — it must
live there, not in tsconfig (the Nest CLI reads nest-cli.json;
plain `tsc` ignores it; ts-jest does not apply it, so there is
no Jest swagger test). `main.ts` post-processes the document:
15 public operations declare no security, every other operation
gets `security: [{borrowbox_session: [], borrowbox_csrf: []}]`
(fail-closed), every non-GET documents the required
`x-csrf-token` header, standard 400/401/403/404/409 responses
reference the new `ErrorResponse` schema. Four upload endpoints
carry `@ApiConsumes('multipart/form-data')` + `@ApiBody` binary
schema. New `scripts/swagger-smoke.mjs` (per-check PASS/FAIL,
exit 1 on failure) is wired into the smoke script. Message
threads are paged: `GET /bookings/:id/messages?limit&before&after`
(new `GetMessagesQueryDto`, default 50, max 100, UUID cursors),
stable `(createdAt, id)` tuple ordering, cursor resolved to its
row first, foreign-conversation cursor → 404, response gains
`hasMore` / `oldestId` / `newestId`; the web loads the latest
page, polls only `after=newestId` (ref-tracked, deduped), and
"Load earlier messages" prepends `before=oldestId` preserving
scroll. Status claims: grep over README / RELEASE-NOTES / docs
found no deployed / independently-approved claims; README now
says 70 paths; RELEASE-NOTES gained a corrections section stating
local verification only. Also fixed 8 lint errors and 22
Prettier drifts introduced by corrections A–E, so lint,
format:check and typecheck are clean again.

**Changed paths.** `apps/api/src/listings/listings.service.ts`,
`apps/api/prisma/schema.prisma` (comment),
`apps/api/nest-cli.json`, `apps/api/src/main.ts`,
`apps/api/src/messages/dto/get-messages.dto.ts` (new),
`apps/api/src/messages/messages.service.ts`,
`apps/api/src/messages/messages.controller.ts`,
`apps/api/src/bookings/bookings.controller.ts`,
`apps/api/src/listings/listings.controller.ts`,
`apps/api/src/reports/reports.controller.ts`,
`apps/api/src/users/users.controller.ts`,
`scripts/swagger-smoke.mjs` (new),
`apps/api/test/listings.e2e-spec.ts`,
`apps/api/test/messages.e2e-spec.ts`,
`apps/web/src/lib/api.ts`,
`apps/web/src/pages/MessagesPage.tsx`,
`apps/web/src/pages/MessagesPage.test.tsx`,
`README.md`, `RELEASE-NOTES.md`, plus lint/format repair in
`apps/api/test/admin.e2e-spec.ts`,
`apps/api/test/auth.e2e-spec.ts`,
`apps/api/test/handover.e2e-spec.ts`,
`apps/api/test/reports.e2e-spec.ts`,
`apps/api/test/test-database-guard.spec.ts`,
`apps/web/src/App.tsx`,
`apps/web/src/components/ReportForm.tsx`,
`apps/web/src/components/ReportForm.test.tsx`,
`apps/web/src/pages/AdminPage.tsx`,
`apps/web/src/pages/AdminPage.test.tsx`,
`docs/decisions/security-headers.md`, `docs/deployment.md`,
`docs/guides/admin-guide.md`, `docs/trust/admin.md`,
`e2e/admin.spec.ts`, `e2e/context.ts`, `e2e/global-setup.ts`.

**Tests.** EXPLAIN test (5,000 rows, 1% camera): plan contains
`listings_title_description_fts_idx`, API total exactly 52 (2
seeded + 50 synthetic); manual EXPLAIN on 5,013 rows showed a
`Bitmap Index Scan on listings_title_description_fts_idx`,
rows=52. Messages API e2e (60-message thread: latest 50
`hasMore`, older 10, union 60 unique, empty poll, limit=10,
limit 0/101 → 400, foreign cursor → 404) 9/9; MessagesPage web
test 6/6. Swagger smoke: 70 paths, 29/29 schemas with
properties, 65 secured operations, 15/15 public, CSRF header on
mutations, 4 multipart endpoints — `SWAGGER_SMOKE_OK`.

**Before / after.** Search: index never used (Seq Scan) →
`Bitmap Index Scan on listings_title_description_fts_idx`.
OpenAPI: 0/28 schemas with properties, 0 secured → 29/29
schemas, 65 secured, 15 public, 70 paths. Messages: whole
thread every 30s → latest 50 + `after` poll + on-demand older
pages.

**Remaining risk.** If both `before` and `after` are supplied,
`after` wins (undocumented edge; no test). The EXPLAIN test
needs 5,000 rows to be selective (300 rows still Seq-Scanned);
it inserts and deletes its own fixture rows. `scripts/**` is
excluded from ESLint, so `scripts/swagger-smoke.mjs` is covered
by its own run, not by lint.

## Verification (F) — from clean corrected source

All evidence files live in `evidence/` next to the checkpoints
in the review package. Counts below are the final corrected
counts; the README / RELEASE-NOTES historical Phase 9/10 counts
were deliberately left as labelled history (see E).

Gates run, repeated 2026-12-13 evening after the
`detectOpenHandles` script fix (`evidence/corr-gates.txt`,
**`OVERALL_FAIL=0`**):

- prisma:generate, prisma:validate, lint, format:check,
  typecheck: exit 0
- API tests (Jest + Supertest): **399/399, run twice on fresh
  fixtures** (Phase 10: 360/360)
- Database tests: **39/39 ×6 runs**
- `jest --detectOpenHandles` (api config): **399/399, exit 0**
- `jest --detectOpenHandles` (db config): **39/39, exit 0**
- Web tests (Vitest): exit 0 in the gates run; full counts in
  the standalone capture below
- Browser tests (Playwright): **37 passed / 19 skipped by
  design** (Phase 10: 34 passed / 18 skipped)
- Builds (API + web): exit 0 (web bundle 431.17 kB / gzip
  121.01 kB)

Web tests, standalone capture (`evidence/corr-web.txt`): **20
files, 87 passed** (Phase 10: 80).

Fresh install + Phase 10 → corrected upgrade
(`evidence/corr-upgrade.txt`, **`OVERALL_FAIL=0`**):

- Fresh DB: 10 migrations deploy cleanly; **24 tables**
  (23 app + `_prisma_migrations`), exclusion + FTS +
  pickup-dedup indexes, `ACCOUNT_WARNING` + `CATEGORY` enum
  labels, `saved_items` table/unique/FKs, both correction
  columns (`disputes.resolution_note`,
  `sessions.authenticated_at`); the seed guard refuses a
  non-`borrowbox`/`borrowbox_test` database (exit 1, as designed)
- Upgrade: the 8-migration Phase 10 schema deploys, the Phase
  10 seed runs on it, then deploying the full schema applies
  **only the two correction migrations**; the current seed then
  runs twice with identical counts (users 3, categories 8,
  listings 12, bookings 11, events 38, reviews 4); final state
  10 migrations, both new columns present. The pre-upgrade seed
  needs the Prisma client generated from the Phase 10 schema —
  the current client selects every scalar field (including the
  new columns) in every dispute/session query, so even the
  Phase 10 seed fails on the old schema with the new client
  (proven twice: P2022 `disputes.resolution_note`). The script
  generates the old client from the Phase 10 schema
  (`git show 3511f21:.../schema.prisma`), seeds, restores the
  current client (trap-guarded), and verifies the restored
  client knows both new columns.

Restricted-role CI reproduction (`evidence/corr-ci.txt`,
**`OVERALL_FAIL=0`**; local only, never hosted GitHub Actions):

- generate, validate, lint, format:check, typecheck: exit 0
- Fresh `borrowbox_test` on the main cluster (5432) as
  `borrowbox_ci` (least privilege, password reset per run):
  migrate deploy, seed ×2, **API 399/399**, **DB 39/39**, web
  exit 0, builds exit 0, re-seed, categories verified (8, exact
  names), **Playwright 37 passed / 19 skipped**
- Two script fixes were needed for the fresh drop/recreate:
  a fresh database has a fresh `public` schema, so the script
  re-applies the `borrowbox_ci` grants (USAGE/CREATE on the
  schema, table/sequence privileges, default privileges) and
  pre-creates the `citext` + `btree_gist` extensions the init
  migration needs (the restricted role cannot create
  extensions; without this, migrate deploy fails with
  `permission denied to create extension "citext"`). Both fixes
  are documented in the script itself.
- Environment note: a runtime restart at 22:01 Dhaka wiped
  PostgreSQL a 10th time (main cluster down, overnight cluster
  gone). Both clusters were rebuilt from the rebuild script and
  both databases re-migrated and re-seeded twice with clean
  counts before the CI re-run. No source was lost (home and
  workspace persist across restarts).

Live smoke (`evidence/corr-smoke.txt`, `SMOKE_DONE`):

- Health live 200, ready `ok`; bookings / notifications /
  messages without a session → 401; web preview 200
- Swagger smoke `SWAGGER_SMOKE_OK`: 70 paths, 29/29 schemas
  with properties, 65 secured operations, 15/15 public, CSRF
  header on mutations, 4 multipart endpoints
- Dead-DB API: live 200, ready `error`

Screenshots (`evidence/corr-*.png`, all 8 read back and
checked): browse desktop (13 listings, search filters),
save toast top-right ("Saved … Find it under Saved items.",
`✓ Saved`), report form with evidence upload ("Report
submitted. A moderator will review it.", `corr-evidence.png`
→ `Uploaded`, "1 of 1 photo uploaded."), admin reports queue
("Page 1 of 1 · 2 total", Previous/Next, "View case"), admin
report case view ("Reported: … (LISTING)", "Assigned to:
Nobody yet", "Evidence photo" link), admin dispute case view
(resolution + booking-outcome selects, "Resolution note (staff
only)", booking timeline REQUESTED → DISPUTED), paged message
thread ("Load earlier messages", 60-message thread), saved page
at 390px mobile (clean account row after the D4 follow-up).
The first report-case shot caught a script bug (screenshot
taken while the case was still "Loading case…"); the script
now waits for the loaded case content.

Clean-install check (extracted source, `npm ci`): **PASS —
`OVERALL_FAIL=0`** (`evidence/corr-clean-install.txt`,
script `clean-install-corr.sh`).

The candidate snapshot is the `git archive` of the corrections
branch at commit `19dbe44` (this log), extracted to
`clean-install/borrowbox/` — 301 tracked files, no `.git`,
no `node_modules`, no `.env`. From that extracted source only:

- `npm ci --ignore-scripts --no-audit` exit 0 (`--ignore-scripts`
  is the recorded Phase 9 workaround: `@scarf/scarf`
  post-install telemetry hangs on the proxy; Prisma is
  generated explicitly right after)
- `prisma:generate`, `prisma:validate`, lint, format check,
  typecheck, API build, web build — all exit 0
- Web tests: **20 files, 87 passed, exit 0**
- Migrate deploy + seed ×2 on the disposable dev database
  `borrowbox_clean`: identical counts (users 3, categories 8,
  listings 12, bookings 11, booking events 38, reviews 4)
- Migrate deploy + seed ×2 on the disposable test database
  `borrowbox_test`: identical counts
- API tests: **399/399, 37 suites, exit 0**
- DB tests: **39/39, 6 suites, exit 0**
- Recursive diff against the working copy: identical apart
  from the documented exclusions (`.git`, `node_modules`,
  `dist`, `.env`, coverage, test-results, playwright-report,
  `.turbo`, `tsconfig.tsbuildinfo`, `uploads/`)

Two script defects were found and fixed during this check, and
are recorded here so they are not mistaken for product defects:

1. The first `.env` generation silently left `DATABASE_URL`
   pointing at the real dev database (a bash-quoted regex `$`
   anchor was mangled), so the first run's dev migrate/seed
   hit the dev DB instead of `borrowbox_clean`. Replaced with
   string surgery on the URL path and verified the pathnames
   before re-running.
2. The seed guard only allows `borrowbox`/`borrowbox_test`,
   so a renamed test database can never pass — the guard
   rejects it and DB specs assert the exact name. The
   clean-install test database therefore keeps the real name
   `borrowbox_test` (it is disposable: the test global setups
   migrate and re-seed it fresh on every run), while the dev
   database stays isolated as `borrowbox_clean`. The dev seed
   still needs the guard relaxed for `borrowbox_clean`, done
   in the clean copy only (after format:check, restored
   before the diff) — same pattern as the fresh-upgrade script.

Playwright was not re-run from the clean copy: the browser
journeys (37 passed / 19 skipped) were already run from the
identical tree in gates and restricted CI, and the clean
install's diff proves the tree is the same. This limitation is
stated, not hidden.

### Open item (resolved) — `jest api --detectOpenHandles` exit 1 in the first gates run

In the first gates run this step reported 105 failed / 294
passed while the identical suite passed 399/399 twice without
the flag. The step runs immediately after the six `test:db`
runs, which truncate every table, and the gates script did not
re-seed the test database before it. Reproduction confirmed the
cause: after a re-seed, the same command passes **399/399,
37 suites, exit 0** (`evidence/corr-detect-open-handles.txt`).
The gates script was fixed (re-seed before that step; Vitest
counts now grepped explicitly) and the full gates run repeated:
**`OVERALL_FAIL=0`**, with `jest api detectOpenHandles`
**399/399, exit 0** inside the gates run itself.

## Second self-review (13 Dec 2026 evening) — 10/10 PASS

Full text: `reports/second-review.md`. A separate reviewer
re-checked every correction against the actual code, the git
history, and the evidence files (not the log's word for it).
All ten rounds passed: authorization/scope, architecture
preservation, migrations, booking concurrency, dispute
terminality, auth/session/token safety, uploads/EXIF/rate
limits/CSP, search/OpenAPI/messages, test isolation and
evidence honesty, package exclusions and documentation claims.
Every count in this log was re-read from the evidence files or
source and matches.

Five minor findings, none blocking. Two were closed before
packaging; three are accepted as documented limitations.

### Closed before packaging

- **F-1 — upload rate limit had no 429 test.** Search and
  report 429 tests existed; the 60/min upload limit did not.
  New listings test (`apps/api/test/listings.e2e-spec.ts`):
  60 image uploads (one per fresh listing, so the 8-image
  limit is never under test), 61st is 429 `RATE_LIMITED`
  with `Retry-After`, allowed again after clearing test rate
  limits. Commit `5ff3211`.
- **F-2 — message cursor precedence untested and
  undocumented.** When both `before` and `after` are given,
  `after` wins. New messages test
  (`apps/api/test/messages.e2e-spec.ts`): a request with both
  cursors behaves exactly like an `after` poll (no newer
  messages, `hasMore` false). The service doc comment in
  `apps/api/src/messages/messages.service.ts` now states the
  precedence. Commit `5ff3211`.

After these closes the full API suite is **401/401** (was
399/399 in gates/CI/clean-install — those runs are recorded
above exactly as they ran; the two new tests were added after
them). Lint and format check clean. The two affected specs
were verified together first (59/59), then the full suite
(401/401).

### Accepted as documented limitations

- **F-3 — no dedicated test for admin queue loading/error
  states or keyboard operation of pagination on narrow
  screens.** Functional pagination is tested (25 total, page
  2, acting on an older record). Not added: the queues and
  pagination already have passing functional coverage, and
  adding a dedicated loading/error/keyboard test would be a
  new test surface, not a correction of a review finding.
- **F-4 — fixture sessions vs UI logins are separated in code
  but not recorded as an explicit artifact.** Cookie sessions
  in fixture code vs real UI login in `auth.spec.ts`. No
  functional gap; the separation is in the code.
- **F-5 — bundle size differs 0.56 kB between builds.**
  The log's 431.17/121.01 kB figure matches the clean-install
  build; gates/CI builds report 430.61/120.75 kB. An
  immaterial build-to-build difference, not a defect.

With the second self-review passing and F-1/F-2 closed, the
corrected source is ready for packaging. The snapshot for the
package is the `git archive` of the corrections branch at the
commit that adds this section; its SHA-256 is recorded in the
package checksums, not here.
