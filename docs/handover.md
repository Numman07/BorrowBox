# BorrowBox final handoff report (blueprint §27)

Local verification only: Phases 0–10, two independent-review
correction rounds, the overnight final review and the
14 Dec 2026 regression-fix round (post-return dispute dates,
immutable dispute deadline, block/request race) are complete
on this machine. Nothing is deployed, published or pushed;
independent re-review of the corrected package is pending.

## Implemented features

P0 (all done): registration, login, profiles, listings with
image upload, PostgreSQL full-text search/filter, availability
blocks, booking requests with owner approval/rejection,
handover, return, reviews.

P1 (done unless noted): saved items, in-app notifications
(including report-outcome notifications), booking-scoped
messaging, booking calendar (`/calendar`), cancellation
policy, dispute workflow (including a 7-day post-return
window), audit log, §20 analytics on the admin dashboard,
user blocking, moderator restrict/suspend of ordinary
accounts, public listings on public profiles, informational
deposit field.

Out of scope for v1 (not implemented, by blueprint): real
payment processing, escrow, insurance, delivery, native apps,
automated ID verification, mandatory paid APIs.

Remaining gaps, documented rather than faked: email-change
flow, platform-settings management, admin MFA,
account-deletion erasure self-service, activation/request-
conversion analytics (no view tracking), notification emails,
idempotency keys on booking creation (identical-retry dedupe
exists), Postman collection beyond Phase 1 health endpoints.

## Architecture

- Web: React 19 + TypeScript + Vite 7 + Tailwind 4, plain
  controlled forms and a typed API client (deviation recorded
  in `docs/decisions/frontend-and-response-shape.md`).
- API: NestJS 11 modular monolith, REST under `/api/v1`,
  84 operations over 73 paths.
- Database: PostgreSQL 16 + Prisma 6.19.3, 24 application
  tables, forward-only migrations.
- Storage: local disk for listing/evidence/avatar images,
  re-encoded with EXIF stripped; random storage keys.
- Auth: server-side sessions (HttpOnly cookie), CSRF cookie +
  header on mutations, bcrypt cost 12, rate limits,
  role-based guards (guest / user / moderator / admin) plus
  ownership checks, deny by default.

## Repository map

- `apps/web/` — frontend (`src/pages`, `src/components`,
  `src/lib/api.ts` typed client).
- `apps/api/` — backend modules under `src/` (auth, users,
  listings, bookings, messages, notifications, reviews,
  reports, saved, admin, health, mail, storage),
  `prisma/schema.prisma`, `prisma/migrations/`, `test/`.
- `e2e/` — Playwright journeys (see `e2e/README.md` for the
  UI-login vs fixture-session split).
- `docs/` — topic docs, decisions (ADRs), database schema,
  support workflow, this handover.
- `scripts/` — Swagger smoke, make-moderator helper.
- Root: `package.json` workspaces, `docker-compose.yml`,
  `.env.example`, `README.md`, `RELEASE-NOTES.md`,
  `SECURITY.md`.

## Database

14 migrations, applied forward-only. Core constraints:
citext unique email, listing slug unique, CHECK constraints
(ratings, date ranges, non-negative fee/deposit, no
self-booking), booking-owner trigger, GiST exclusion
constraint preventing overlapping confirmed bookings for the
same listing (half-open intervals), partial unique indexes
for one open report per reporter/target and pickup-reminder
dedup, `user_blocks` primary key with self-block check.
Details: `docs/database/schema.md`.

## API

Local Swagger UI: `http://localhost:3000/api/docs`; OpenAPI
JSON: `http://localhost:3000/api/docs-json` (73 paths, 84
operations, security declarations matching the runtime
guards; `node scripts/swagger-smoke.mjs` asserts the
contract against a running built API). Endpoint groups:
health, auth, users (profile, public profile/listings,
blocking, avatar), categories, listings (search, CRUD,
images, availability), bookings (request, approve/reject,
cancel, handover, return, disputes, evidence), messages,
notifications, reviews, reports, saved items, admin
(dashboard + analytics, queues, moderation, audit).

## Run instructions

```bash
npm ci
cp .env.example .env   # set DATABASE_URL etc. for local PostgreSQL
npm run prisma:generate
npm run prisma:migrate:deploy
npm run db:seed
npm run build
node apps/api/dist/main.js          # API on :3000
npm run preview --workspace=@borrowbox/web   # web on :5173
```

Tests (each entry point prepares the isolated
`borrowbox_test` database through the shared guarded setup):

```bash
npm test            # API unit/e2e
npm run test:db     # database integration
npm run test:web    # frontend
npm run test:e2e    # Playwright, both projects
npm run lint && npm run format:check && npm run typecheck
```

## Test evidence

Verified locally 14 Dec 2026: three complete regression
rounds on fresh isolated databases before the final review
(API 424/424, database 39/39, web 92/92, Playwright 39
passed / 21 skipped), then the regression-fix round after
independent review held approval over three new failing
tests. That round reproduced all three failures on the
reviewed candidate first, then verified the fixes with a
full fresh-database round (Prisma generate/validate, lint,
format check, typecheck, both builds, fresh migration
deploy + status, seed twice, API/database/web suites,
Playwright both projects, health and Swagger smoke),
raw npm entry points on distinct empty application/test
databases, and populated Phase 2 and reviewed Phase 10
upgrades with `returned_at` backfill checks. Results:
**API 437/437 (39 suites), database 40/40, web 93/93,
Playwright 39 passed / 21 skipped** (skips are
project-specific scenarios that run on their intended
desktop/mobile project). Hosted CI has not run; deployment
has not happened.

## Security

Implemented: session + CSRF guards, RBAC + ownership,
privacy-shaped public responses, rate limits (auth, search,
uploads, reports, messages), upload validation with
re-encode/EXIF strip, structured access logs without query
strings or bodies, explicit JSON body limit, audit log for
every staff action, blocking, report/dispute workflows.

Remaining risks: one unresolved production dependency
advisory (`deepmerge-ts` via Prisma, GHSA-ggr8-5vv4-36mx;
fixed only by a Prisma major upgrade — not forced), CSP
disabled on the API (ADR in
`docs/decisions/security-headers.md`), per-process rate
limits, no admin MFA, legal pages are drafts awaiting owner
and lawyer review.

## Demo accounts

Seeded local-only demo users (synthetic; never use in
production): `ayesha.demo@borrowbox.local`,
`tanvir.demo@borrowbox.local`,
`nusrat.demo@borrowbox.local`, password `DemoPass123!`.
Staff accounts are never seeded; create one locally with
`npm run make-moderator -- <email> [MODERATOR|ADMIN]`.

## Deployment

Documented in `docs/deployment.md`; not performed. Still
needed from the owner: hosting/database provider choice and
credentials, real SMTP, production secrets, HTTPS/HSTS at
the edge, backup automation, legal review of the draft
pages, and the Prisma major-upgrade decision for the
deepmerge-ts advisory.

## Known limitations

See README "Known limitations" for the full list. Headlines:
legal drafts, no deployment/hosted CI verification, no
email notifications, no idempotency keys, evidence has no
delete endpoint, suspended users' listings stay visible
until hidden, quantity-one bookings only, Postman collection
is Phase 1 only.

## Next steps

1. Independent review of this package; fix findings.
2. Owner decisions: deployment provider, SMTP, legal review,
   Prisma major upgrade.
3. Hosted CI green, then staging deploy with backups.
4. Email-change flow, notification emails, idempotency keys.
5. Admin MFA and platform settings if the team grows.
