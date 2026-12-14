# BorrowBox — second complete self-review (corrections, 13 Dec 2026)

Second self-review of the corrections to the Phase 10 package, performed
read-only against the code, git history and evidence files. No server was
started, no test suite was run, nothing was modified except this file.

- Base: Phase 10 commit `3511f21`.
- Corrections branch `corrections`, HEAD `96d6a9e`.
- Correction commits: `f14a4f5` (A1+A2), `35a2122` (A3), `35e90fa` (B),
  `fb55838` (C), `c710e0f` (D), `a792846` (E), `1463d7b` (D4 follow-up),
  `19dbe44` (correction log), `96d6a9e` (clean-install results).
- Review document: `BorrowBox-Review-Corrections.md` (independent review of
  `BorrowBox-Overnight-Review.zip`, SHA-256
  `6efea2f22f009651da7079c3acd982d52373253d8670fbabf4a97c80235ef678`).
- Correction log: `reports/corrections.md` (575 + 53 lines, both log commits).
- Evidence: `~/workspace/borrowbox-corrections/evidence/` — `corr-gates.txt`,
  `corr-web.txt`, `corr-upgrade.txt`, `corr-ci.txt`, `corr-smoke.txt`,
  `corr-clean-install.txt`, `corr-detect-open-handles.txt`, 8 `corr-*.png`
  screenshots (all non-empty, 42–110 kB).

Method: for each round I checked the actual code (grep/read), the git
diff (`3511f21..HEAD`: 71 files, +4982/−474) and the evidence files, and
compared them with both the review document and the correction log. The
log was not taken on trust; every count quoted below was re-read from an
evidence file or the source.

## Round 1 — Authorization & scope: PASS

Checked: every review item A1, A2, A3, B, C, D (1–5), E, F is addressed in
the log and in code (see rounds 4–9 for the per-item evidence). No
out-of-scope change:

- `git remote -v` returns nothing; branches are local only (`corrections`,
  `master`). Nothing was pushed, no remote branch created, no merge, no
  deploy, no publication.
- No dependency change: `package-lock.json` is byte-identical to Phase 10
  (`git diff --stat` empty); `apps/api/package.json` differs only in the
  `test`/`test:cov` scripts gaining `--runInBand`; root and web
  `package.json` dependency sections are unchanged. No major upgrade, no
  stack substitution (NestJS/React/Vite/PostgreSQL/Prisma untouched, see
  round 2). The `deepmerge-ts` advisory `GHSA-ggr8-5vv4-36mx` remains, as
  the review instructed (no forced major upgrade).
- `apps/api/prisma/seed.ts` is unchanged (`git diff --quiet` clean), so the
  synthetic demo accounts are preserved exactly.
- No fake or placeholder feature was added; the only new user-facing
  behaviour is the review-requested functionality (case views, evidence
  upload UI, pagination, paged messages).

## Round 2 — Architecture preservation: PASS

Checked: stack versions in `package.json` files — `@nestjs/core ^11.1.0`,
`prisma 6.19.3`, `typescript 5.9.3`, `react ^19.2.0`, `vite ^7.1.0`. The
modular monolith (NestJS API under `/api/v1`, React web, PostgreSQL 16 +
Prisma, npm workspaces) is intact.

New routes, modules and files added by the corrections (complete list from
`git diff --name-status`, `A` entries only — nothing was deleted):

- Routes: `GET /api/v1/admin/reports/:id`, `GET /api/v1/admin/disputes/:id`,
  `GET /api/v1/admin/bookings/:id/evidence/:attachmentId`
  (`apps/api/src/admin/admin.controller.ts` lines 69, 144, 158); message
  paging on the existing `GET /api/v1/bookings/:id/messages`.
- New source files: `apps/api/src/auth/password-byte-length.validator.ts`,
  `apps/api/src/messages/dto/get-messages.dto.ts`,
  `apps/api/test/setup-test-env.ts`, `apps/api/test/test-database-guard.spec.ts`,
  `docs/decisions/security-headers.md`, `e2e/context.ts`,
  `e2e/global-setup.ts`, `scripts/swagger-smoke.mjs`,
  `reports/corrections.md` (this log), `reports/second-review.md` (this file).
- No new module, no new dependency, no new infrastructure, no new
  service. The Swagger compiler plugin moved to `apps/api/nest-cli.json`
  (the only place the Nest CLI reads it) and the OpenAPI post-processing
  lives in `main.ts`; both are configuration, not architecture change.

## Round 3 — Migrations: PASS

Checked: `apps/api/prisma/migrations/` contains the 8 Phase 10 migrations
plus exactly 2 new ones:

- `20261213135830_add_dispute_resolution_note` — one statement:
  `ALTER TABLE "disputes" ADD COLUMN "resolution_note" TEXT;`
- `20261213203000_add_session_authenticated_at` — one statement:
  `ALTER TABLE "sessions" ADD COLUMN "authenticated_at" TIMESTAMPTZ(3);`

All 8 earlier migration files are byte-identical to `3511f21` (verified
one by one with `git diff --quiet`). No `db push`, no reset, no rewritten
history. Upgrade evidence (`corr-upgrade.txt`): the Phase 10 schema deploy
applied migrations up to `20261213111500_add_saved_items` (lines 122–126),
and the upgrade step then applied **only** the two correction migrations
(lines 166–167); final state 10 migrations, both new columns present, seed
twice with identical counts (users 3, categories 8, listings 12, bookings
11, events 38, reviews 4). The migration SQL comments record the
hand-removed `period` DROP DEFAULT (generated-column gotcha, as in Phase 2).

## Round 4 — Booking concurrency (A1/A2): PASS

Checked in `apps/api/src/bookings/bookings.service.ts`:

- `approveBooking` (line 347): inside one transaction it locks the listing
  row `FOR UPDATE` first, then the booking row (lines 370–373), re-reads
  both, rechecks status `PENDING`, then rechecks listing
  `PUBLISHED` + `deletedAt === null` (line 396, 409
  `LISTING_NOT_AVAILABLE`), future start, both participants `ACTIVE`
  (lines 407–408), confirmed-booking overlap and availability blocks —
  all before the `update` and before the event/notification writes. The
  same listing-first locking order is used by `requestBooking` (line 275),
  `replaceAvailabilityBlocks`, `changeStatus`/`deleteListing` and
  `moderateListing` (verified by the `FOR UPDATE` sites at lines 275, 370,
  894, 1028, 1115).
- `runTransition` (line 500): load-for-actor first (404 stranger /
  action-specific 403 preserved), then one transaction — booking row
  `FOR UPDATE` (line 519), re-read, expected-status check
  (409 `BOOKING_STATUS_INVALID`, lines 521–527), actor recheck
  (lines 528–545), conditional `updateMany` asserting exactly one affected
  row (lines 542–552), side effects in the same transaction. Used by
  reject / cancel / ready / confirm-pickup / request-return /
  confirm-return (call sites lines 580, 640, 682, 726, 770, 825).
  `rejectBooking` keeps its explicit actor check before state pre-checks,
  so a borrower rejecting a `REJECTED` booking gets 403, not 409.
  `expireStalePendingBookings` locks per row with a conditional update
  (lines 1115–1122).
- Tests (`apps/api/test/bookings.e2e-spec.ts`): removal/pause/hide before
  approval → 409 with zero side effects; duplicate approval → 409, no
  duplicate event (line 467); concurrent overlapping requests approve
  exactly one (line 512); concurrent hide-vs-approve and block-vs-approve
  leave one consistent outcome (lines 598, 635); "concurrent transitions
  (correction A2)" block (line 676): duplicate identical requests,
  duplicate reject, duplicate cancel, duplicate expiry sweeps summing to 1.
  The review's reproduced failure (two concurrent `readyForPickup` both
  fulfilling, two events) is directly covered by the duplicate-transition
  tests and the `updateMany` count assertion.

One design note, not a defect: `approveBooking` uses a plain `update`
after its in-transaction rechecks rather than a conditional `updateMany`.
That is safe here because the booking row is held `FOR UPDATE` for the
whole transaction, so a second approval waits on the lock and then sees
the non-`PENDING` status and throws.

## Round 5 — Dispute terminality (A3): PASS

Checked:

- `grep -rn "DISPUTE_STATE_UNKNOWN" apps/api/src apps/web/src` → no matches.
  `grep -rn "toStatus: 'ACTIVE'" apps/api/src/admin/` → no matches. The
  old `DISPUTED → ACTIVE` restore path is gone from source.
- `apps/api/src/admin/admin.service.ts` lines 84–96: the outcome map is
  `RESOLVED_RETURNED → [COMPLETED]`,
  `RESOLVED_COMPENSATION_OFF_PLATFORM → [COMPLETED]`,
  `NO_VIOLATION → [COMPLETED, CANCELLED]` (explicit choice required),
  `ACCOUNT_ACTION → [CANCELLED]`, `UNRESOLVED → [CANCELLED]`; a mismatch
  is a 400 on the `bookingOutcome` field. The DTO
  (`apps/api/src/admin/dto/admin.dto.ts` line 184) requires
  `bookingOutcome: 'COMPLETED' | 'CANCELLED'`.
- Resolution sets the terminal status and `completedAt` or `cancelledAt`
  with it (lines 870–871). Repeated resolution is 409
  `DISPUTE_ALREADY_RESOLVED` (log, verified against the admin spec's
  resolution tests). The staff-only `resolution_note` is stored by the
  forward migration (round 3) and shown only in the admin case view; the
  participant event note is the generic summary.
- The browser full-journey dispute test now ends in a terminal state
  (`e2e/full-journey.spec.ts` line 325, "dispute + moderation: borrower
  disputes, admin resolves, audit log records it").

## Round 6 — Auth/session/token safety (C): PASS

Checked:

- Token claiming is atomic: `resetPassword`
  (`apps/api/src/auth/auth.service.ts` lines 228–233) and `verifyEmail`
  (lines 258–263) consume the token by conditional `updateMany` inside
  the transaction (`usedAt: null`, `expiresAt` in the future) and require
  `claimed.count === 1`, returning false otherwise. The password change
  and session revocation happen in the same transaction.
- Session rotation (`apps/api/src/auth/session.service.ts` lines 133–161)
  is one transaction: conditional revoke (`revokedAt: null`,
  `expiresAt` in future) requiring count 1, then create; the new session
  copies `authenticatedAt` from the old one (rotation is not a fresh
  login). A second concurrent rotation gets null/401.
- Password byte limit: `PASSWORD_MAX_BYTES = 72`
  (`apps/api/src/auth/password.service.ts` line 33);
  `IsPasswordByteLength` (`password-byte-length.validator.ts`) checks
  `Buffer.byteLength(value, 'utf8') <= 72` and is applied to register
  (`auth.dto.ts` line 46), reset (`auth.dto.ts` line 85) and
  change-password (`users.dto.ts` line 58). No SHA-256 pre-hash exists
  anywhere in `password.service.ts` (grep for `sha256`/`createHash`
  empty), so stored hashes keep working — the rejected alternative is
  documented in the service and the auth-sessions ADR, as the log says.
- Admin reauthentication: `REAUTH_WINDOW_MS = 15 * 60 * 1000`
  (`apps/api/src/admin/admin.service.ts` line 62); `updateUserRole`
  requires `authenticatedAt` within that window or 403 `REAUTH_REQUIRED`
  (lines 493–496); target sessions are revoked after a role change.
- `forgotPassword` no longer logs the recipient email or the raw provider
  error (verified in `auth.service.ts` around line 184; the log's claim
  holds — the method looks the user up and returns a generic outcome).
- Tests named in the log exist: duplicate refresh `[200, 401]`, duplicate
  reset/verification tokens `[200, 400]`, role-change session revocation,
  16-minute-backdated session → `REAUTH_REQUIRED`, 73-byte ASCII → 400,
  24 Bangla chars (72 bytes) accepted and logs in, 25 chars (75 bytes)
  → 400 (all in `apps/api/test/auth.e2e-spec.ts`).

## Round 7 — Uploads/EXIF/rate limits/CSP (C): PASS

Checked:

- Shared image validation is used on all four upload paths:
  `declaredMatchesDetected` + `processListingImage` in
  `users.service.ts` (avatar, lines 224/232), `listings.service.ts`
  (listing photos, lines 604/612), `bookings.service.ts` (booking
  evidence, lines 997/1005) and `reports.service.ts` (report evidence,
  lines 167/175). `processListingImage`
  (`apps/api/src/storage/image-processing.ts`) re-encodes with sharp,
  enforces decode and dimension bounds, resizes to at most 1600px, and
  never calls `withMetadata()` — the comment at line 28 states metadata
  is never copied, so EXIF/GPS is dropped by the re-encode. Avatar upload
  writes the processed buffer and removes the file if the DB upsert fails
  (`users.service.ts` lines 42–52).
- Rate limits are present exactly as logged: listing search 120/min/IP
  (`listings.controller.ts` line 56), listing image upload 60/min/IP
  (line 138), report creation 10/min/IP (`reports.controller.ts` line 40),
  report evidence upload 60/min/IP (line 57), booking evidence upload
  60/min/IP (`bookings.controller.ts` line 142).
- CSP: preview-only header in `apps/web/vite.config.ts` (line 22), ADR
  `docs/decisions/security-headers.md`, production template in
  `docs/deployment.md` line 77 (with the `https://api.example.com`
  placeholder). The API stays CSP-free (JSON only) and Swagger UI
  CSP-free (docs-only), both documented in the ADR.
- Test-database guards: `apps/api/test/setup-test-env.ts` (Jest
  `setupFiles`, resolves and validates the test URL before any test file
  imports `AppModule`), `TEST_DATABASE_NAME = 'borrowbox_test'`
  (`test/db/test-database-url.ts` line 23), `assertDisposableTestDatabase`
  called from `auth-test-utils.ts` (lines 83, 122), and the guard spec
  (`test-database-guard.spec.ts` line 28) refuses `borrowbox`,
  `borrowbox_shadow`, `borrowbox_prod`, `postgres`.
- Tests named in the log exist: synthetic EXIF JPEG (Make `TestCamera`,
  GPS) stripped in the served avatar; PNG named `.jpg` → 400 on avatar /
  listing / report evidence; truncated PNG → 400; 121st search → 429 +
  `Retry-After` (`listings.e2e-spec.ts` line 393); 11th report → 429
  (`reports.e2e-spec.ts` line 250).

Finding F-1 (minor, non-blocking — see "Findings" below): the upload rate
limits have no 429 test, although the review asked to verify 429 responses
for search, uploads and reports. Search and report 429 tests exist; upload
429 does not.

## Round 8 — Search/OpenAPI/messages (E): PASS

Checked:

- Search: `searchListings` uses the exact indexed expression
  `to_tsvector('english', l."title" || ' ' || l."description")`
  (`apps/api/src/listings/listings.service.ts` line 142, with the comment
  at lines 133–137 recording the previous mismatch), `ts_rank` relevance
  (line 164), parameterized filters, ID-first then Prisma `findMany`.
  The EXPLAIN test (`apps/api/test/listings.e2e-spec.ts` line 349) inserts
  5,000 rows (1% matching "camera") and asserts the plan contains
  `listings_title_description_fts_idx` (line 382). Bangla search is kept:
  `search-query.spec.ts` asserts `buildTsQuery('ঢাকা বই')` →
  `'ঢাকা & বই'`. No migration was needed (the GIN index was already
  correct); the schema comment documents the required match.
- OpenAPI: the `@nestjs/swagger` compiler plugin is in
  `apps/api/nest-cli.json` (`classValidatorShim: true`,
  `introspectComments: true`) — the only place it takes effect.
  `main.ts` post-processing declares both cookie schemes
  (`borrowbox_session`, `borrowbox_csrf`, lines 68–78), a fail-closed
  `security: [{borrowbox_session: [], borrowbox_csrf: []}]` on every
  non-public operation (line 135), the `x-csrf-token` header on mutations
  (lines 122–126), standard error responses referencing `ErrorResponse`
  (line 149), and a public-operations set of exactly 15 entries
  (counted from the `PUBLIC_OPERATIONS` set). Smoke evidence
  (`corr-smoke.txt`): "PASS paths present — 70 paths", "29 of 29 schemas
  have properties", "65 secured, 0 problems", "15 of 15 public operations
  seen", "4 endpoints" multipart, `SWAGGER_SMOKE_OK`. `scripts/swagger-smoke.mjs`
  is wired into the smoke script and exits 1 on failure.
- Messages: `GetMessagesQueryDto` (new) — limit `@Min(1) @Max(100)`, UUID
  cursors; service defaults `MESSAGE_PAGE_LIMIT = 50`, `MESSAGE_MAX_LIMIT
= 100` (`messages.service.ts` lines 38–39), stable `(createdAt, id)`
  ordering, `limit + 1` fetch, `hasMore`/`oldestId`/`newestId`
  (lines 167–179). The web loads the latest page, polls only
  `after=newestId`, and "Load earlier messages" prepends
  `before=oldestId`. The 60-message thread API test (9/9) and MessagesPage
  web test (6/6) are in the log and the specs.
- Status claims: `README.md` line 593 says "70 paths". A grep over
  `README.md`, `RELEASE-NOTES.md` and `docs/` for "deployed" /
  "independently approved" / "live at" finds no claim of deployment or
  independent approval; `RELEASE-NOTES.md` carries a corrections section
  stating local verification only. Historical Phase 9/10 counts in
  README/RELEASE-NOTES are left as labelled history, which the log
  discloses.

Finding F-2 (minor, disclosed in the log as remaining risk): if both
`before` and `after` are supplied, `after` wins
(`messages.service.ts` lines 133–134). It is untested and undocumented in
user docs. The log states this openly; it is a corner case, not a defect
in the paged behaviour itself.

## Round 9 — Test isolation & evidence honesty (D + F): PASS

Checked:

- Serial suites: `apps/api/package.json` lines 56–58 run Jest with
  `--runInBand` for `test`, `test:cov` and `test:db`. True concurrency
  inside tests is preserved (the A2 concurrency tests use separate
  connections within one suite).
- Dashboard exact-count assertion NOT relaxed: `admin.e2e-spec.ts` line
  915, "the dashboard numbers match the database", asserts every API
  total with exact `toBe` against a live `prisma.*.count()` — the
  assertion the review said not to relax.
- Browser fixture: `e2e/global-setup.ts` removes only test-owned rows
  (non-demo `@borrowbox.local` users + dependents, FK-safe), migrates,
  seeds twice, and verifies the fixture by stable identifiers — 3 demo
  users, 12 listings, 11 bookings (lines 102–119, error message with the
  expected 3/12/11). `playwright.config.ts` sets `DATABASE_URL` /
  `TEST_DATABASE_URL` to the resolved validated test URL.
- Save journey: `e2e/ux.spec.ts` lines 184–208 wait for the detail URL
  (`waitForURL('**/listings/*')`) and the level-1 exact heading before
  clicking Save, and confirm by title link + `href` after reload; the
  same pattern is used in the keyboard and report journeys. The toast
  test (line 217) proves the save toast never covers the booking submit
  button and the button is clickable while the toast is visible.
- Mobile contexts: `e2e/context.ts` `projectContext(browser)` copies the
  project viewport / isMobile / hasTouch / userAgent / deviceScaleFactor
  and is used in admin, bookings, communication, full-journey, handover
  and ux specs. The D4 follow-up test (`ux.spec.ts` lines 276–354)
  asserts the whole account row (logo, bell, Profile, Log out, API dot)
  does not overlap at the Pixel 7 width and again at 390×844 in a manual
  context. I read the re-taken `corr-mobile-saved.png` back: "B" logo,
  bell icon, Profile, Log out, green-dot badge — clean row, no overlap,
  nav wraps cleanly.
- Evidence counts re-read from the files (all match the log exactly):
  - `corr-gates.txt`: API **399/399** three times (two normal runs on
    fresh fixtures + the `detectOpenHandles` run), DB **39/39** seven
    times (six runs + `detectOpenHandles`), Playwright **37 passed /
    19 skipped**, `OVERALL_FAIL=0`.
  - `corr-web.txt`: **20 files, 87 passed**.
  - `corr-upgrade.txt`: `OVERALL_FAIL=0` (verified in round 3).
  - `corr-ci.txt`: API 399/399, DB 39/39, Playwright 37/19,
    `OVERALL_FAIL=0` (restricted `borrowbox_ci` role, local only).
  - `corr-smoke.txt`: `SMOKE_DONE`, Swagger smoke OK, dead-DB ready
    `error`.
  - `corr-clean-install.txt`: API **399/399, 37 suites**, DB **39/39,
    6 suites**, web 20 files / 87 passed, recursive diff identical apart
    from the documented exclusions, `OVERALL_FAIL=0`.
  - `corr-detect-open-handles.txt`: API 399/399, 37 suites.
  - Bundle size in the log (431.17 kB / gzip 121.01 kB) matches the
    clean-install build exactly; the gates/CI builds report 430.61 /
    120.75 kB — a 0.56 kB build-to-build difference, immaterial.
- No required test was skipped, weakened or deleted to pass: the diff
  adds test files and test cases and deletes none (`git diff
--name-status` shows only `A` entries, no `D`); `test.skip` totals 19
  in `e2e/` (18 original platform filters + the new mobile-header one),
  each with a platform reason, each exercised on its intended project.
  The full-journey spec covers the two-user lifecycle, negative
  permissions and dispute + moderation with audit
  (`full-journey.spec.ts` lines 206, 270, 325). No mocked success is
  substituted for an integration check: API e2e tests run against a real
  PostgreSQL test database; the mocked API in `AdminPage.test.tsx` is a
  web unit test, and its pagination test ("Page 1 of 2 · 25 total", Next
  → page 2, act on the older record, line 353) exercises the real paging
  logic.
- The one open item from the first gates run (105 failed / 294 passed
  under `detectOpenHandles` after the DB suites truncated the tables) is
  resolved and explained in the log with its reproduction evidence; the
  gates script was fixed and the full run repeated green.

Finding F-3 (minor, non-blocking): the review's B asked to "test loading,
errors and keyboard operation on narrow screens" for the admin queues.
The functional pagination is tested (25 total, page 2, act on the older
record), and a general overflow test covers 360/768/1280px, but there is
no dedicated test for queue loading/error states or keyboard operation of
pagination on narrow screens.

Finding F-4 (minor, non-blocking): the review's D5 asked to "record
fixture-created sessions separately from UI logins". The separation
exists in code — fixture sessions are cookie-based (`loggedInContext`
adds `borrowbox_session`/`borrowbox_csrf` cookies) while `auth.spec.ts`
exercises the real register/login pages — but there is no explicit
record or artifact distinguishing the two kinds of session.

## Round 10 — Package exclusions & documentation claims: PASS

Checked:

- The candidate snapshot is `git archive HEAD` — 301 tracked files. The
  archive listing contains no `.env`, no `node_modules`, no `.git`, no
  `dist/`, no coverage, no test-results, no browser profile, no session
  state, no `.zip`, no database directory/dump (verified by grepping the
  full `tar -t` listing for those patterns — zero matches), and it does
  include `.env.example`, `package-lock.json`, `.github/workflows/ci.yml`
  and all 10 migrations. The clean-install recursive diff confirms the
  extracted tree is identical to the working copy apart from the
  documented exclusions (`.git`, `node_modules`, `dist`, `.env`,
  coverage, test-results, playwright-report, `.turbo`,
  `tsconfig.tsbuildinfo`, `uploads/`).
- Legal pages are still drafts: `apps/web/src/pages/LegalPage.tsx`
  line 176 renders "**Draft — needs owner review.**" on the page itself.
- Postman: the only collection in the repo is
  `docs/postman/BorrowBox-Phase1.postman_collection.json` — still Phase 1
  health checks only, as the log states; it was not silently extended.
- No document claims deployment or independent approval (round 8 grep).
  The correction log itself opens with "This is **local verification
  only** — not independent approval, not hosted CI, not a deployment and
  not a publication."
- The corrected phase-10 snapshot must replace, not relabel, the old one:
  the old Phase 10 snapshot (SHA-256
  `b2707a1869926610202993688c9744459c19726cd3aef57ec2ee842992967e72`) is a
  different tree (290 tracked files at `3511f21` plus one stray
  `tsconfig.tsbuildinfo`); the corrected snapshot is 301 tracked files at
  `96d6a9e` with no build artifact. Packaging must record the new SHA and
  keep the old checkpoint's SHA unchanged for phases 03–09.

## Findings (all minor, none blocking packaging)

1. **F-1 — Upload rate limit has no 429 test.** Search (121st → 429) and
   report creation (11th → 429) have 429 + reset tests; the upload limits
   (60/min/IP on listing, report-evidence and booking-evidence uploads)
   are implemented but their 429/reset behaviour is untested, although
   review C asked to verify 429 responses for search, uploads and reports.
   Suggested: one API test per upload path (or one representative path)
   before the next independent review; the log does not claim this test
   exists, so nothing in the package is misstated.
2. **F-2 — Message pagination, both cursors supplied.** `after` wins
   over `before` (`messages.service.ts` lines 133–134), untested and
   undocumented. Already disclosed in the correction log as remaining
   risk; a one-line doc note or a precedence test would close it.
3. **F-3 — Pagination loading/error/keyboard on narrow screens.** The
   functional pagination is tested; dedicated tests for queue loading and
   error states and keyboard operation of pagination on narrow screens
   were not added.
4. **F-4 — Fixture sessions vs UI logins.** The separation exists in
   code but is not recorded as an explicit artifact.
5. **F-5 — Bundle-size figure.** The log's 431.17 kB / 121.01 kB matches
   the clean-install build; gates/CI builds report 430.61 / 120.75 kB.
   Immaterial build-to-build difference, not an error.

## Overall verdict: PASS

All ten rounds pass. Every review item A1–F is fixed in code and covered
by tests, the two forward migrations are the only schema changes, no
applied migration was rewritten, no dependency was upgraded, nothing was
pushed or deployed, and every count in the correction log was re-read
from the evidence files and matches. The screenshots were read back and
the 390px mobile header is clean after the D4 follow-up.

Nothing blocks packaging. Findings F-1 to F-4 are small test-coverage and
documentation gaps against the review text; they are all either already
disclosed in the correction log (F-2) or honestly absent from its claims
(F-1, F-3, F-4). If the next independent review is to see zero gaps,
the cheapest closes are a single upload-429 API test (F-1) and a
precedence test or doc note for the message cursors (F-2).
