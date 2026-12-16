# BorrowBox — release notes

## Regression fixes after independent review (14 Dec 2026)

Independent review held final approval over three new failing
tests. All three were reproduced on the reviewed candidate,
then fixed without redesign or unrelated features:

- A dispute opened after an early return no longer reacquires
  the old reservation. `bookings.returned_at` (migration
  `20261214230000_add_booking_returned_at`, backfilled from the
  return record or original completion) marks the physical
  return; the overlap exclusion constraint and every
  date-blocking query now require `returned_at IS NULL`, so a
  post-return case stays visible with evidence access while a
  later booking stands. Live disputes still block dates.
- Staff resolution preserves the original return/completion
  time; the moderation timestamp lives on the dispute row.
  The 7-day post-return window runs from the earliest of
  `returnedAt`/`completedAt`, inclusive at exactly 7 days, in
  both API and UI, and repeat decisions cannot extend it.
- Block/unblock, the final booking-request eligibility
  decision and message sending serialize on a deterministic
  per-pair advisory lock. A block committed while a request
  queues on the listing now refuses it (404 owner-blocked,
  409 `BLOCKED` borrower-blocked) with nothing created; an
  unblock that commits first lets it through.

Verified locally on fresh isolated databases: **API 437/437
(39 suites), database 40/40, web 93/93, Playwright 39 passed
/ 21 skipped by design**, plus lint, format, typecheck, both
builds, migration status, raw npm entry points on distinct
empty application/test databases, and populated Phase 2 and
reviewed Phase 10 upgrades. Local verification only — not
independent approval, hosted CI, deployment or publication.
Nothing was pushed to GitHub.

## Final follow-up and overnight review (14 Dec 2026)

The follow-up independent review of the corrected package and
the autonomous Phase 0–10 blueprint review are complete locally.
Highlights:

- Booking terms are locked as a whole under an approved booking,
  including fee currency and the informational deposit; listing
  edits and approvals serialize on the listing row lock.
- A booking request revalidates listing visibility, ownership,
  participant status and start time after taking the listing
  lock, so pause/hide/remove races cannot create a booking.
- Every test entry point prepares only the validated, isolated
  `borrowbox_test` database, seeds it twice, verifies the demo
  fixture and preserves unrelated sentinel data.
- OpenAPI now documents 73 paths / 84 operations with concrete
  success models and guard-accurate security; the CSRF header is
  documented on mutations only.
- Overnight blueprint gaps closed: booking calendar, §20
  analytics, user blocking, moderator restrict/suspend for
  ordinary accounts, public listings on public profiles,
  informational deposit, a 7-day post-return dispute window,
  report-outcome notifications, §13 validation minimums,
  password visibility toggles, structured access logs, an
  explicit JSON body limit, retention rules and a §27 handover
  document (`docs/handover.md`).
- Three complete regression rounds on fresh isolated databases
  passed with the same results each round: **API 424/424,
  database 39/39, web 92/92, Playwright 39 passed / 21 skipped
  by design**. Clean-install and Phase 2 upgrade checks also
  passed locally.

This remains **local verification only**. It is not independent
approval, hosted CI, deployment or publication. Nothing was
pushed to GitHub or deployed. Legal pages remain drafts, the
Postman collection remains Phase 1 only, real SMTP is untested,
and the `deepmerge-ts` advisory still needs a Prisma
major-upgrade decision.

## Corrections after independent review (13 Dec 2026)

An independent review of the Phase 10 package found issues
in the booking lifecycle, moderation, access/privacy,
reproducibility, search and API documentation. Every item was
fixed in place (see `reports/corrections.md` for the
per-item log with changed paths, root causes, tests and
outcomes). Highlights:

- Booking approvals recheck listing availability under the
  same row lock; every lifecycle transition is atomic
  (conditional update, exactly one row, side effects in one
  transaction); duplicate requests are idempotent.
- Dispute resolutions are terminal and explicit: the finding
  and the booking outcome (COMPLETED / CANCELLED) are separate
  choices; a booking is never silently restored to a live state.
- Report evidence upload in the UI; staff case views with
  booking timeline and evidence (audited); admin queues are
  paginated; toasts no longer cover the booking submit button.
- Reset/verification tokens and session rotation are atomic;
  new passwords are limited to 72 UTF-8 bytes; admin role
  changes need a login within 15 minutes; avatars are
  re-encoded (EXIF stripped); search/uploads/reports are rate
  limited; the web preview serves a strict CSP.
- API tests run serially against the disposable test database;
  the browser run gets a clean fixture on the same database.
- Search uses the full-text index expression verbatim
  (proven by EXPLAIN); the OpenAPI document now has real
  models, security requirements on protected operations and a
  smoke test; message threads are paged.

This is still **local verification only** — it is not
independent approval, not hosted CI, not a deployment and not
a publication. Nothing was pushed to GitHub or deployed.

## v0.1.0 — release candidate (13 Dec 2026)

First complete release candidate. All P0 acceptance criteria
pass locally (see `reports/phase-10.md` for the exact evidence).
This is a **local verification only** — it is not independent
approval, not hosted CI, not a deployment and not a publication.

### What is in it

- **Auth & profiles (Phase 3):** registration, server-side
  sessions + CSRF, email verification, password reset, profiles,
  avatars, account-deletion requests, rate limits.
- **Listings & discovery (Phase 4):** create/edit/publish/pause/
  archive/delete, categories, real PostgreSQL full-text search,
  availability blocks, local image upload with re-encoding and
  EXIF stripping.
- **Booking engine (Phase 5):** request/approve/reject/cancel,
  expiry, database-level overlap protection (GiST exclusion
  constraint, proven by a real two-transaction concurrency test).
- **Handover, return & disputes (Phase 6):** pickup/return
  confirmations, booking timeline, dispute opening and the five
  documented resolutions. After the corrections, every
  resolution is terminal (COMPLETED or CANCELLED, chosen
  explicitly) — a booking is never restored to a live state.
- **Communication (Phase 7):** booking-scoped messages,
  in-app notifications, pickup reminders, 30-second polling
  that fetches only new messages; threads are paged (50 per
  page, older pages on demand).
- **Trust, reporting & admin (Phase 8):** moderated reviews
  (average at 3+ approved), reports with private evidence,
  moderator/admin panel, audit log for every high-impact action,
  user status control (ACTIVE / LIMITED / SUSPENDED) and warnings.
- **UX & accessibility (Phase 9):** saved items, Help & Safety
  page, four legal pages (drafts), toasts, skeletons, keyboard/
  focus handling, WCAG 2.1 AA contrast fixes, admin UI gaps closed.
- **QA & release (Phase 10):** Swagger/OpenAPI at `/api/docs`
  (70 paths, 11 tags; after the corrections the document has
  real models, security requirements and a smoke test), user/
  admin/deployment guides, CONTRIBUTING, SECURITY, three new
  ADRs, updated ERD/schema, these release notes.

### Test evidence (Phase 9 numbers, re-verified in Phase 10)

- API: 360/360 (Jest + Supertest, 34 suites)
- Database: 39/39 ×6 runs
- Web: 80/80 (Vitest, 20 files)
- Browser: 29 passed / 17 skipped by design (Playwright,
  real API + isolated PostgreSQL)
- Fresh database: 24 tables, 8 migrations; upgrade from the
  Phase 2 fixture applies only the later migrations.
- Restricted-role CI reproduction (`borrowbox_ci`): all green.
- Live smoke: live 200, ready ok, unauthenticated 401s,
  dead-database ready 503.
- No secret committed (secret scan clean).

### Known limitations

See `README.md` "Known limitations (Phase 10)". The most
important ones for an operator:

- Legal pages are drafts needing owner (or lawyer) review.
- No payments, insurance, delivery, native apps or automated
  ID verification — out of v1 by design.
- Notifications are in-app only (no email/WebSocket/push).
- Email is local-only in this build; SMTP is untested against
  a real server.
- Demo accounts use the documented password `DemoPass123!` —
  disable or re-password them before any real deployment.
- `deepmerge-ts@7.1.5` advisory GHSA-ggr8-5vv4-36mx remains
  (fixed in 8.0.0; needs a Prisma major-upgrade decision).
- The Postman collection covers Phase 1 health checks only.
- CI is a local reproduction; the GitHub Actions workflow has
  never run on GitHub. Docker Compose has not been live-tested.

### Upgrade notes

- Migrations are forward-only (8 total). Never rewrite an
  applied migration, never `db push` or `migrate reset`.
- Rollback is by database backup + previous release archive
  (see `docs/deployment.md`).
- The seed is idempotent and safe to re-run; it repairs
  previously seeded demo rows but never creates staff users.

### Next steps (prioritized)

1. Independent review of this package (ChatGPT) and the
   fixes it asks for.
2. Owner review of the legal pages (or a lawyer).
3. Prisma major-upgrade decision (deepmerge-ts advisory).
4. SMTP against a real server, then email notifications.
5. Postman collection updated to the full API.
6. Skeletons for the four pages that still show text loading
   states (Profile, Public profile, My listings, Messages).
7. Shared store (Redis) for the message rate limit before any
   multi-instance deployment.

## R4 final candidate (16 Dec 2026)

Documentation/security/release verification round.
READ-ME-FIRST.md added (missing through R3; guide was
START-HERE.md + README.md). README test counts reconciled
to evidence: API 452 (40 suites), Playwright 43 passed /
21 skipped. security-review.md and dependency-audit.md
added: per-process rate-limit limitation documented
(single-instance deployment; shared store required for
multi-instance), real SMTP NOT VERIFIED, Windows NOT
VERIFIED, deepmerge-ts advisory is transitive via Prisma
CLI chain, fix needs Prisma major upgrade (not forced).
Not production-ready. Nothing pushed or deployed.
