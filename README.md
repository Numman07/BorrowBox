# BorrowBox

Community borrowing platform — borrow useful items from people in your
community instead of buying them. People list items they own, others request
them for a defined period, owners approve, and both sides record handover
and return.

> **Status: Phases 0–14 complete locally (15 Dec 2026),
> including email change, admin MFA, platform settings,
> deletion completion, support tickets, idempotency and the
> CI Save-button test correction; awaiting final independent
> review — not deployed.** Windows quick start: `START-HERE.md`
> (Bangla). The
> monorepo, PostgreSQL 16, Prisma 6.19.3, all 18 blueprint
> entities + 4 auth tables + saved items + user blocks (35 tables), database-level
> integrity (CHECK constraints + a booking overlap exclusion
> constraint + a booking-owner trigger), version-controlled
> migrations, idempotent seed data, server-side session auth
> (bcrypt cost 12, CSRF, rate limits, local-only email),
> profiles, avatars and account-deletion requests are done and
> verified, and so are owner-managed listings: real PostgreSQL
> full-text search, categories, publish/pause/archive/delete,
> booking-terms lock, availability blocks and local image upload
> with re-encoding and EXIF stripping — **452 API unit/e2e +
> 40 database integration tests, 93 frontend tests and
> Playwright browser journeys (43 passed, 21 skipped by
> design: each skipped scenario runs on its intended
> desktop/mobile project)**. Bookings with
> approval/rejection/cancellation/expiry and the full
> handover/return/dispute flow are done too, as is booking-scoped
> messaging with in-app notifications and pickup reminders.
> Reviews, reports and the admin panel (dashboard, moderation,
> disputes, audit log) are done, and Phase 9 added saved items,
> Help & Safety and legal pages, toasts, skeletons, keyboard/focus
> handling and WCAG 2.1 AA contrast fixes. Phase 10 finished
> the QA pass, documentation and release notes; the correction
> rounds then hardened booking-term locking (including fee
> currency), request revalidation under concurrency, safe
> reproducible test setup, and the OpenAPI contract. The
> overnight final review then closed the remaining blueprint
> gaps: booking calendar, §20 analytics, user blocking,
> moderator restrict/suspend, public listings, informational
> deposit, post-return dispute window and report-outcome
> notifications.
> Swagger/OpenAPI docs are served at `/api/docs`.

## Stack

| Layer    | Technology                                                                | Version                      |
| -------- | ------------------------------------------------------------------------- | ---------------------------- |
| Frontend | React + TypeScript + Vite + Tailwind CSS                                  | React 19, Vite 7, Tailwind 4 |
| Backend  | NestJS + TypeScript (modular monolith)                                    | NestJS 11                    |
| Database | PostgreSQL 16 + Prisma 6.19.3 (schema, migrations, seed)                  | PostgreSQL 16, Prisma 6.19.3 |
| Quality  | ESLint 10 (flat config), Prettier, TypeScript strict, Jest 29 + Supertest | TS 5.9 (see note)            |
| CI       | GitHub Actions                                                            | —                            |

**TypeScript note:** TypeScript 7 is installed globally on this machine, but
NestJS 11, Prisma and Vite tooling are built and tested against TypeScript
5.x. This repo therefore pins **TypeScript 5.9.3** everywhere. Do not upgrade
to TypeScript 7 until the framework tooling supports it.

## Prerequisites

- Node.js ^20.19.0 || ^22.13.0 || >=24 and npm 10+ (developed with Node 24.22.1, npm 10.9.4)
- PostgreSQL 16 (see setup below)
- No Docker, paid API, paid email or paid hosting is required.

## Repository layout

```text
borrowbox/
├── apps/
│   ├── api/                  # NestJS API — src/main.ts, src/app.module.ts
│   │   ├── prisma/
│   │   │   ├── schema.prisma       # 35 tables, 18 enums (blueprint §10)
│   │   │   ├── migrations/         # version-controlled migrations
│   │   │   ├── seed.ts             # idempotent dev seed (8 categories,
│   │   │   │                       # 3 demo users, 12 listings, 11 bookings)
│   │   │   └── seed-assets/        # 13 placeholder SVG images
│   │   ├── scripts/
│   │   │   └── ci-setup-test-db.mjs # creates the restricted CI test role/DBs
│   │   ├── src/
│   │   │   ├── auth/         # sessions, CSRF, rate limits, roles, DTOs
│   │   │   ├── users/        # private/public profiles, avatar, deletion
│   │   │   ├── listings/     # search, lifecycle, images, availability
│   │   │   ├── storage/      # local image validation + sharp processing
│   │   │   ├── mail/         # MailService: local / smtp / disabled
│   │   │   ├── config/       # env.validation.ts — fail-fast env checks
│   │   │   ├── database/     # DatabaseModule + PrismaService (one client)
│   │   │   └── health/       # /health/live and /health/ready (Prisma probe)
│   │   └── test/
│   │       ├── db/           # database integration tests (isolated test DB)
│   │       │   └── test-database-url.ts # shared test-URL resolver + guards
│   │       ├── db-global-setup.ts      # applies migrations to the test DB
│   │       ├── test-database-url.spec.ts # resolver refusal tests (no DB)
│   │       └── global-setup.spec.ts    # globalSetup refusal tests (mocked)
├── docker/postgres/
│   └── 01-create-test-databases.sql # compose init: test + shadow DBs
│   └── web/                  # React + Vite app — src/App.tsx, pages incl.
│                            # browse, listing detail, my listings, forms
├── docs/
│   ├── auth/                 # authentication.md, profiles.md
│   ├── listings/             # listings.md, search.md, images.md
│   ├── database/             # ERD, schema, migrations, seed-data
│   └── decisions/            # booking-overlap-strategy.md, auth-sessions.md
├── e2e/                      # Playwright browser journeys (auth, listings)
├── playwright.config.ts      # chromium + mobile projects, real API + web
├── .github/workflows/ci.yml # install → generate → validate → lint →
│                            # format → typecheck → setup test DBs →
│                            # migrate → tests → build
├── .env.example              # copy to .env; never commit .env
├── docker-compose.yml        # portable PostgreSQL (Docker path)
├── eslint.config.mjs         # flat config, type-aware, root + per-app
├── tsconfig.base.json        # shared strict TypeScript settings
└── package.json              # npm workspaces (apps/*) + root scripts
```

## Setup

```bash
# 1. Install dependencies (clean install from the lockfile)
npm ci

# 2. Configure environment
cp .env.example .env
# Edit .env — set a real SESSION_SECRET (32+ chars in production).
# DATABASE_URL defaults to postgresql://borrowbox:borrowbox@localhost:5432/borrowbox

# 3. Set up PostgreSQL 16 (one of the two paths below).
#    Credentials are split in two on both paths: a bootstrap
#    administrator (used once to create things) and the application
#    user (used by the API, least privilege). The API never connects
#    as a superuser, and no password is ever written into a file
#    that is committed.
#
#    Existing database: if the `borrowbox` database and the
#    `borrowbox` user already exist (for example after a reinstall),
#    skip the CREATE steps and just verify with the checks below.
#    Nothing here drops or recreates an existing database.
#
# Path A — local apt install (used on this machine; Docker is not installed)
sudo apt-get update
sudo apt-get install -y postgresql
pg_ctlcluster 16 main start   # start PostgreSQL BEFORE any psql setup commands
pg_lsclusters                 # cluster 16/main must show "online" on 5432
sudo -u postgres psql -c "CREATE USER borrowbox WITH LOGIN PASSWORD '<strong-random-password>' NOSUPERUSER NOCREATEDB NOCREATEROLE;"
sudo -u postgres psql -c "CREATE DATABASE borrowbox OWNER borrowbox;"
sudo -u postgres psql -c "CREATE DATABASE borrowbox_test OWNER borrowbox;"     # integration tests
sudo -u postgres psql -c "CREATE DATABASE borrowbox_shadow OWNER borrowbox;"   # shadow DB for `migrate dev`
sudo -u postgres psql -c "REVOKE CONNECT ON DATABASE postgres FROM borrowbox;"
sudo -u postgres psql -c "REVOKE CONNECT ON DATABASE template1 FROM borrowbox;"

# Verify the application user's privileges (all three must be f):
sudo -u postgres psql -tAc "SELECT rolname, rolsuper, rolcreatedb, rolcreaterole, rolcanlogin FROM pg_roles WHERE rolname='borrowbox';"
# Expected: borrowbox|f|f|f|t
# Verify connectivity as the application user (TCP + password):
PGPASSWORD='<strong-random-password>' psql "postgresql://borrowbox@localhost:5432/borrowbox" -tAc "SELECT 1, current_user, current_database();"
# Expected: 1|borrowbox|borrowbox
#
# VM restarts: PostgreSQL lives outside the home directory, so a VM
# replacement removes the install and the data directory. Reinstall
# with the commands above (the development data is synthetic, so
# re-run `migrate deploy` and `db:seed` afterwards — nothing
# irreplaceable is lost), then start it with
# `pg_ctlcluster 16 main start`. After an ordinary reboot (no VM
# replacement) the same start command is enough.
#
# Then set DATABASE_URL in .env to the application user (never the
# postgres superuser):
# DATABASE_URL=postgresql://borrowbox:<strong-random-password>@localhost:5432/borrowbox
# Also set SHADOW_DATABASE_URL (same user, borrowbox_shadow database)
# and TEST_DATABASE_URL (same user, borrowbox_test database) in .env.
# See .env.example.
#
# Path B — Docker Compose (portable; needs Docker)
# 1. Set the bootstrap (administrator) credentials in your shell:
export POSTGRES_BOOTSTRAP_USER=borrowbox_admin
export POSTGRES_BOOTSTRAP_PASSWORD='<a-strong-random-password>'
# 2. Start the container (port bound to 127.0.0.1 only):
docker compose up -d postgres
#    On first start with an empty volume, the init script
#    docker/postgres/01-create-test-databases.sql creates the
#    borrowbox_test and borrowbox_shadow databases as well as
#    borrowbox. (It runs only once; an existing volume needs the
#    manual CREATE DATABASE commands below instead.)
# 3. Create the least-privilege application user inside the container:
docker compose exec postgres psql -U "$POSTGRES_BOOTSTRAP_USER" -d borrowbox -c "CREATE USER borrowbox WITH LOGIN PASSWORD '<app-password>' NOSUPERUSER NOCREATEDB NOCREATEROLE;"
docker compose exec postgres psql -U "$POSTGRES_BOOTSTRAP_USER" -d borrowbox -c "ALTER DATABASE borrowbox OWNER TO borrowbox;"
docker compose exec postgres psql -U "$POSTGRES_BOOTSTRAP_USER" -d borrowbox -c "ALTER DATABASE borrowbox_test OWNER TO borrowbox;"
docker compose exec postgres psql -U "$POSTGRES_BOOTSTRAP_USER" -d borrowbox -c "ALTER DATABASE borrowbox_shadow OWNER TO borrowbox;"
# 4. Point the API at the application user in .env (DATABASE_URL above).
# The container's data lives in the named volume `pgdata`, so the
# database survives `docker compose down`.
#
# Your laptop (Postman, pgAdmin, Docker): if Docker is installed on your
# laptop, use Path B there even though this machine uses Path A.
# - Postman: import `docs/postman/BorrowBox-Phase1.postman_collection.json`
#   and run the two health requests (liveness, readiness). The
#   `baseUrl` variable defaults to `http://localhost:3000`.
# - pgAdmin: register a server with Host `localhost`, Port `5432`,
#   Maintenance database `borrowbox`, Username `borrowbox`, and the
#   application password from your `.env` (the one in `DATABASE_URL`).
#   That works for both Path A and Path B — the Docker port is bound
#   to 127.0.0.1, so pgAdmin connects to localhost either way.
#
# 4. Common steps — run after EITHER path (generate the client,
#    apply the migrations, seed the development data):
npm run prisma:generate      # generate Prisma Client from the schema
npm run prisma:migrate:deploy   # creates all 24 application tables + constraints
npm run prisma:migrate:status   # "Database schema is up to date!"
npm run db:seed                 # 3 demo users, 8 categories, 12 listings
#                              # (idempotent — safe to run again; also
#                              # corrects previously seeded demo rows)
#
# 5. Start both apps
npm run dev        # API on :3000, web on :5173
```

## Database (Phase 2 + Phase 3 auth tables)

Prisma 6.19.3 + PostgreSQL 16. Full detail in `docs/database/`:

- `docs/database/ERD.md` — entity-relationship diagram (Mermaid).
- `docs/database/schema.md` — all 35 tables, 18 enums, CHECK
  constraints, indexes, deletion behaviour, polymorphic-target
  integrity.
- `docs/database/migrations.md` — migration workflow, shadow
  database, non-destructive recovery, the Prisma engine-download
  workaround for proxied machines.
- `docs/database/seed-data.md` — demo users, listings, bookings
  in every state, seeded counts, idempotency.
- `docs/decisions/booking-overlap-strategy.md` — why the overlap
  protection is a GiST exclusion constraint over a generated
  half-open `tstzrange` column, which statuses block dates
  (including DISPUTED), and the concurrency evidence.
- `docs/decisions/auth-sessions.md` — why sessions (not JWT),
  bcrypt cost 12, CSRF double-submit + session binding, the custom
  rate limiter and the local-only mail provider.
- `docs/decisions/modular-monolith.md` — why one process with
  strict module boundaries, and what would change to split it.
- `docs/decisions/upload-storage.md` — local filesystem storage,
  re-encoding + EXIF strip, private evidence, and why not S3.
- `docs/decisions/notifications.md` — persisted in-app
  notifications, polling, and why no email/WebSocket in v1.

## Guides and handover

- `docs/guides/user-guide.md` — how to list, find, request,
  hand over, return, review and report.
- `docs/guides/admin-guide.md` — moderation, disputes,
  suspensions and audit review.
- `docs/deployment.md` — local production run, free-tier
  deployment (documented, not performed), rollback and incident
  response.
- `CONTRIBUTING.md` — branch naming, commit style, PR checklist,
  coding conventions, test requirements.
- `SECURITY.md` — threat model, controls, reporting process,
  deployment checklist, secret scan.
- `RELEASE-NOTES.md` — v0.1.0 release candidate notes and known
  limitations.

In short: **35 tables** (the 18 blueprint entities — User,
UserProfile, Category, Listing, ListingImage, AvailabilityBlock,
Booking, BookingEvent, Handover, ReturnRecord, Conversation,
Message, Notification, Review, Report, Dispute, Attachment,
AuditLog — plus the Phase 3 auth tables Session,
EmailVerificationToken, PasswordResetToken,
AccountDeletionRequest, plus the Phase 9 SavedItem), all UUID primary keys, all timestamps
`timestamptz` (UTC). Integrity is enforced by the
database, not the application: unique case-insensitive email
(citext), unique slugs, rating 1–5, one review per reviewer per
booking, no self-reviews, start-before-end, owner ≠ borrower,
**booking owner must match the listing owner (trigger
`bookings_listing_owner_match`)**, one-to-one handover/return/
conversation per booking, non-negative fees — and a PostgreSQL
exclusion constraint that makes overlapping confirmed bookings for
the same listing impossible, proven by a real two-transaction
concurrency test (exactly one of two simultaneous approvals
succeeds). Evidence attachments can target reports and disputes
(`TargetType` includes `REPORT` and `DISPUTE`); user photo uploads
remain restricted by the blueprint (JPEG/PNG/WebP, ≤5 MB, ≤8 per
listing, EXIF stripped) and the seed's SVG placeholders are not
user uploads.

The API uses a single `PrismaClient` via `DatabaseModule` /
`PrismaService` (`apps/api/src/database/`). Prisma's own warn/error
logging is disabled (`log: []`) because its raw output embeds
database connection details; failures are reported by the service's
own static log messages and by the health endpoint. The health
readiness probe runs `SELECT 1` through Prisma with a 3s ceiling;
liveness stays independent of the database. Migrations run as a
separate privileged step and never through the runtime client, so
the runtime application account needs no superuser or CREATEDB
privilege — it only owns the databases it connects to.

## Environment variables

| Variable                      | Default                 | Notes                                                                                                                     |
| ----------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                    | `development`           | `development` \| `test` \| `production`                                                                                   |
| `PORT`                        | `3000`                  | API port                                                                                                                  |
| `WEB_ORIGIN`                  | `http://localhost:5173` | CORS allowlist (single bare http(s) origin — no credentials, path, query or fragment)                                     |
| `DATABASE_URL`                | — (required)            | PostgreSQL connection string; must include a user, a host and a database name                                             |
| `SHADOW_DATABASE_URL`         | — (required)            | Shadow database for `prisma migrate dev` (same app user, `borrowbox_shadow`); also needed by `prisma generate`/`validate` |
| `TEST_DATABASE_URL`           | — (tests)               | Isolated database for `npm run test:db` (same app user, `borrowbox_test`); never the dev database                         |
| `SESSION_SECRET`              | — (required)            | Min 32 chars in production; placeholders and whitespace-only values rejected in production                                |
| `POSTGRES_BOOTSTRAP_USER`     | — (compose only)        | Docker Compose bootstrap superuser name; required, never committed                                                        |
| `POSTGRES_BOOTSTRAP_PASSWORD` | — (compose only)        | Docker Compose bootstrap superuser password; required, never committed                                                    |
| `POSTGRES_DB`                 | `borrowbox`             | Database name created by Docker Compose on first start                                                                    |
| `UPLOAD_DIR`                  | `./uploads`             | Local upload storage                                                                                                      |
| `MAX_UPLOAD_BYTES`            | `5242880`               | 5 MB per file                                                                                                             |
| `MAX_IMAGES_PER_LISTING`      | `8`                     | Per listing                                                                                                               |
| `BOOKING_MAX_DAYS`            | `30`                    | Max borrowing duration                                                                                                    |
| `EMAIL_PROVIDER`              | `disabled`              | Email is disabled for local MVP                                                                                           |
| `EMAIL_FROM`                  | —                       | Only used when a provider is configured                                                                                   |

All variables are validated at API startup — the API refuses to start with
a clear error list instead of running misconfigured. Validation error
messages name the variable and the rule only; they never include the
supplied value, so a secret can never leak through an error message, a
log line or a startup crash report.

## Scripts

| Command                                   | What it does                                                                                                                                                                                                                                         |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run dev`                             | API + web together (concurrently)                                                                                                                                                                                                                    |
| `npm run dev:api` / `npm run dev:web`     | One app only                                                                                                                                                                                                                                         |
| `npm run build`                           | Production builds for both apps                                                                                                                                                                                                                      |
| `npm run lint`                            | ESLint (root, API, web)                                                                                                                                                                                                                              |
| `npm run typecheck`                       | `tsc --noEmit` for both apps                                                                                                                                                                                                                         |
| `npm run format` / `npm run format:check` | Prettier write / check                                                                                                                                                                                                                               |
| `npm test`                                | Jest + Supertest — full API unit/e2e suite (prepares the isolated test database itself)                                                                                                                                                              |
| `npm run test:db`                         | Database integration tests (isolated `borrowbox_test` DB)                                                                                                                                                                                            |
| `npm run test:all`                        | API suite + database integration suite                                                                                                                                                                                                               |
| `npm run test:web`                        | Vitest + Testing Library (frontend)                                                                                                                                                                                                                  |
| `npm run test:e2e`                        | Production builds + Playwright browser journeys (desktop + mobile)                                                                                                                                                                                   |
| `npm run prisma:generate`                 | Generate the Prisma Client from the schema                                                                                                                                                                                                           |
| `npm run prisma:validate`                 | Validate the Prisma schema                                                                                                                                                                                                                           |
| `npm run prisma:migrate:dev`              | Create a new migration — use `-- --create-only --name <name>` when the migration will be hand-edited (the normal case here), then apply it with `migrate:deploy`; plain `migrate dev` applies immediately and must not be used for edited migrations |
| `npm run prisma:migrate:deploy`           | Apply pending migrations (development / test)                                                                                                                                                                                                        |
| `npm run prisma:migrate:status`           | Show migration status                                                                                                                                                                                                                                |
| `npm run db:seed`                         | Idempotent development seed (demo users, listings)                                                                                                                                                                                                   |
| `npm run prisma:studio`                   | Open Prisma Studio (database browser)                                                                                                                                                                                                                |

## API

Base URL: `http://localhost:3000/api/v1`

| Endpoint            | Purpose                                                                                                |
| ------------------- | ------------------------------------------------------------------------------------------------------ |
| `GET /health/live`  | Process is running (no dependency checks)                                                              |
| `GET /health/ready` | Process is running **and** PostgreSQL answers `SELECT 1`; returns 503 when the database is unreachable |

The full API is 84 operations over 73 paths (health, auth,
users, listings, bookings, messages, notifications, reports,
reviews, saved items, admin). The OpenAPI document at
`/api/docs` (JSON at `/api/docs-json`) describes every
operation's request and success-response models and the exact
cookie/CSRF requirements of its runtime guards; the sections
below summarize each area.

## Web

Landing shell at `http://localhost:5173` — hero with live search,
the eight launch categories, recently listed items, how-it-works,
and safety guidance, plus a live API status badge that calls
`/api/v1/health/live` (it honestly shows "API offline" when the
API is not running). Browse, listing detail, my listings, my
bookings and the create/edit form are real pages (see Listings &
discovery and Booking engine). No buttons pretend to work.

## Authentication & profiles (Phase 3)

Server-side sessions + HttpOnly cookies (no JWT). Full detail in
`docs/auth/authentication.md` and `docs/auth/profiles.md`.

- `POST /auth/register|login|logout|refresh|forgot-password|reset-password|verify-email`
  and `POST /auth/resend-verification`; `GET|PATCH|DELETE /users/me`,
  `PATCH /users/me/password`, `GET /users/:id/public`,
  `POST /users/me/avatar`, `GET /users/:id/avatar` (all under
  `/api/v1`).
- Passwords: bcryptjs cost 12. Verification/reset tokens: 32
  random bytes, SHA-256 hashed at rest, single-use, 24h/1h TTL.
- CSRF double-submit + session binding on every state-changing
  request; rate limits (login 5/15 min per IP and email);
  generic login/reset responses that never reveal whether an
  account exists.
- Mail: abstract provider — `local` JSON outbox (default in
  development, refused in production), `smtp`, or `disabled`.
- Public profiles expose exactly five fields; private routes have
  no user-id parameter (IDOR by construction). Account deletion is
  a request (PENDING + DELETION_PENDING + all sessions revoked);
  actual erasure is a later admin process.
- Frontend pages: `/register`, `/login`, `/forgot-password`,
  `/reset-password`, `/verify-email`, `/profile`,
  `/profile/password`, `/profile/delete`, `/users/:id`.

## Listings & discovery (Phase 4)

Owner-managed listings with real PostgreSQL full-text search.
Full detail in `docs/listings/listings.md`,
`docs/listings/search.md` and `docs/listings/images.md`.

- `GET /categories`, `GET /listings` (search, filters, sorting,
  bounded pagination: default 20, max 50), `GET /listings/mine`,
  `GET /listings/:slug`, `POST /listings`,
  `PATCH /listings/:id`, `POST /listings/:id/publish|pause|archive`,
  `DELETE /listings/:id`, `POST|DELETE /listings/:id/images`,
  `GET /listings/:slug/images/:imageId`,
  `GET /listings/:id/availability`,
  `PUT /listings/:id/availability-blocks` (all under `/api/v1`).
- Search is PostgreSQL full-text over title + description with a
  hand-written GIN index (Prisma `@@fulltext` is unsupported on
  PostgreSQL); the Prisma `search` filter needs the
  `fullTextSearchPostgres` preview feature. Query terms are
  sanitized before `to_tsquery`; Bangla terms match as exact
  tokens (no Bangla stemming).
- Only PUBLISHED listings are public. Draft/paused/archived/
  under-review/removed listings return 404 to non-owners;
  public responses never include replacement values or owner
  emails. Once a booking is approved, its terms (pickup area,
  rules, fee amount, fee currency, lending mode, accessories)
  lock — only actual changes are rejected, so a title-only
  save still works. Edits serialize with approval on the
  listing row lock, so an edit cannot slip past a concurrent
  approval.
  Deletion is refused while an active booking exists; archiving
  keeps the history.
- Images: JPEG/PNG/WebP only, ≤ 5 MB, ≤ 8 per listing, magic-byte
  checked, re-encoded with sharp (max 1600 px, quality 85, EXIF
  stripped), random UUID names under `UPLOAD_DIR/listings/`.
  Published images are publicly cacheable; owner-only draft
  images are served `private, no-store`.
- Frontend pages: `/browse` (filters in the URL), `/listings/:slug`,
  `/my-listings`, `/listings/new`, `/listings/:slug/edit`.
  Booking requests are real since Phase 5 (see Booking engine).

## Booking engine (Phase 5)

Booking requests, approval, rejection, cancellation and expiry,
with the state machine enforced by the service, not the client.
Full detail in `docs/bookings/bookings.md`.

- `POST /listings/:id/bookings`, `GET /bookings`
  (borrowed/lent/incoming, status filter, bounded pagination:
  default 20, max 50), `GET /bookings/:id`,
  `POST /bookings/:id/approve|reject|cancel` (all under
  `/api/v1`, session + CSRF required).
- A request needs a PUBLISHED listing, a non-owner borrower,
  ACTIVE participants, a future half-open `[startAt, endAt)`
  range of at most `BOOKING_MAX_DAYS` (default 30) and
  acceptance of the pickup rules. Overlapping PENDING requests
  are allowed; overlap with a confirmed booking or an
  availability block is 409.
- Approval locks the listing row and the booking row, rechecks
  everything inside the transaction, then sets APPROVED +
  `approvedAt` and writes exactly one APPROVED event in the
  same transaction. The Phase 2 GiST exclusion constraint is
  the backstop; two concurrent overlapping approvals yield
  exactly one APPROVED booking, one PENDING booking, one
  approval event and a useful 409 for the loser.
- A PENDING booking whose start passes expires: an hourly
  sweep plus lazy expiry on reads and before every decision
  (409 `BOOKING_EXPIRED`), one system event per booking.
  The sweep uses a native timer, not `@nestjs/schedule`
  (version 12 is ESM-only and cannot load under this project's
  CommonJS Jest setup).
- Frontend pages: `/bookings` (Borrowed / Lent / Incoming
  requests), `/bookings/:id` (timeline + only the actions the
  current user may take in this state), and the real request
  form on `/listings/:slug` for logged-in non-owners.

## Handover, return and disputes (Phase 6)

Approval creates a handover checklist; the owner marks the
item ready, the borrower confirms collection (only then does
the booking become ACTIVE), the borrower requests a return,
and the owner inspects and confirms it — completing the
booking with exactly one COMPLETED event. Either participant
can open a dispute on a live booking, which blocks it until
a moderator resolves it (Phase 8). Private evidence photos
support both the handover and the dispute. Full detail in
`docs/bookings/handover.md`.

- `POST /bookings/:id/ready-for-pickup|confirm-pickup|request-return|confirm-return`
  (owner / borrower / borrower / owner, each in its own
  state only, with optional condition notes), `POST
/bookings/:id/disputes` (either participant, reason
  required), `POST /bookings/:id/evidence` and `GET
/bookings/:id/evidence/:attachmentId` (participants only).
  Cancel now also works from READY_FOR_PICKUP, by either
  participant.
- Every transition writes exactly one `BookingEvent` in the
  same transaction as the state change, and records the actor
  and timestamps on the `Handover` / `ReturnRecord` rows.
  Wrong actor → 403, stranger → 404, wrong order or repeated
  confirmation → 409 with no new event.
- Evidence is validated like a listing image (magic bytes,
  sharp re-encode, EXIF stripped, ≤5 MB, at most 8 per
  booking) but stored under `UPLOAD_DIR/evidence/` and served
  only to participants (`private, no-store`), never through
  the public image route.

## Communication (Phase 7)

Every booking has one conversation between its owner and its
borrower — no unrestricted public messaging. Participants send
and read messages (plain text, rendered as React text, never
as HTML); moderators and admins can read but not send; anyone
else gets 404. Sending is limited per user in the service
(20 per 5 minutes). In-app notifications are created in the
same transaction as the booking transition that causes them
(request, approval, rejection, return request, return
completion, dispute), plus an hourly pickup-reminder sweep
that sends exactly one reminder per booking (partial unique
index + check-first + `P2002` catch). Reading never marks
anything read: marking is an explicit action, one
notification or all. Full detail in
`docs/communication/messages.md` and
`docs/communication/notifications.md`.

- `GET /bookings/:id/messages`, `POST
/bookings/:id/messages` (participants only, `body` 1–2000
  chars, 201), `POST /bookings/:id/messages/read`
  (participants only, `{ marked }`).
- `GET /notifications` (own only, `page`/`limit`/`unreadOnly`,
  `{ notifications, unreadCount, total, page, limit }`),
  `POST /notifications/:id/read` (own only, idempotent),
  `POST /notifications/read-all` (`{ marked }`).
- The header bell polls the unread count every 30 seconds
  while logged in and the tab is visible; `/notifications`
  lists, filters and deep-links to bookings; the booking
  detail page links to the conversation.

## Trust, reporting & admin (Phase 8)

After a booking completes, each participant may review the
other once (never themselves). Reviews start `PENDING` and
stay invisible until a moderator or admin approves them; a
rejected review is hidden but retained. The public average
appears only once there are at least 3 approved reviews, so
a single 5-star review never looks like a reputation. Anyone
with an account can report a user, listing, booking, message
or review (never themselves, never a report or dispute); a
second open report for the same target is 409. Report
evidence reuses the Phase 6 pipeline (JPEG/PNG/WebP, ≤5 MB,
magic bytes, EXIF stripped, max 8, private to the reporter
and staff).

The admin area (`/admin`, `/api/v1/admin`) is the moderation
console: a live dashboard, the report queue, user management,
listing moderation, dispute resolution, review moderation,
category management and the audit log. Moderators handle
reports, listings, disputes, reviews and warnings; only
admins change user status/role, manage categories or read
the audit log. Every staff action writes exactly one audit
row in the same transaction, with the actor and the reason —
high-impact actions refuse to run without one. `LIMITED`
means "can log in and read, cannot write"; `SUSPENDED`
means "cannot log in, sessions revoked at once". A staff
member cannot change their own or another admin's status or
role. Disputes resolve to one of five documented outcomes;
every resolution is terminal — the booking moves to COMPLETED
or CANCELLED and is never restored to a live state. The
moderation finding and the booking outcome are separate,
explicit choices: `RESOLVED_RETURNED` and
`RESOLVED_COMPENSATION_OFF_PLATFORM` complete the booking,
`ACCOUNT_ACTION` and `UNRESOLVED` cancel it, and
`NO_VIOLATION` needs the staff member to choose the outcome.
The staff resolution note stays staff-only; participants see
only the generic outcome summary, and both participants are
notified. Full detail in `docs/trust/reviews.md`,
`docs/trust/reports.md` and `docs/trust/admin.md`. The seed
never creates staff users; on a local database promote one
with `npm run make-moderator -- <email> [MODERATOR|ADMIN]`
(`scripts/make-moderator.mjs`, same guards as the seed).

- `POST /bookings/:id/reviews` (participant only, booking
  must be `COMPLETED`, rating 1–5, 201), `GET
/users/:id/reviews` (public, approved only, `{ userId,
reviews, reviewCount, averageRating }`).
- `POST /reports` (201), `POST /reports/:id/evidence`
  (reporter only, while `OPEN`/`IN_REVIEW`, 201), `GET
/reports/:id/evidence/:attachmentId` (reporter or staff,
  private).
- `GET /admin/dashboard`, `GET/PATCH /admin/reports`, `POST
/admin/users/:id/warn`, `GET/PATCH /admin/users/:id/status`,
  `GET/PATCH /admin/users/:id/role`, `GET/PATCH
/admin/listings/:id/moderation`, `GET/PATCH
/admin/disputes/:id`, `GET/PATCH /admin/reviews`,
  `GET/POST/PATCH /admin/categories`, `GET
/admin/audit-logs` — scope split per `docs/trust/admin.md`.
- The completed booking detail page shows the review form;
  public profiles show the review card; `/admin` has
  dashboard, reports, disputes, users, listings, reviews,
  categories and audit sections.

## Quality gates (verified locally, 14 Dec 2026, after the correction rounds)

```bash
npm ci              # clean install — exit 0
npm run lint        # ESLint 10, type-aware — clean
npm run typecheck   # API + web + e2e — clean
npm test            # Jest + Supertest — 40 suites, 452 tests, all pass
npm run test:db     # database integration — 6 suites, 40 tests, all pass
npm run test:web    # Vitest + Testing Library — 93 tests, all pass
npm run test:e2e    # Playwright, real API + isolated PostgreSQL — 43 passed, 21 skipped by design
npm run build       # nest build + vite build — both pass
npm run format:check # Prettier — clean
npm run prisma:validate # schema valid
npm run prisma:migrate:status # "Database schema is up to date!"
```

API documentation: start the API and open
`http://localhost:3000/api/docs` (Swagger UI) or
`http://localhost:3000/api/docs-json` (OpenAPI JSON, 73 paths,
84 operations, 11 tags, concrete request and success-response
models, security declarations matching the runtime guards —
public, optional-session, CSRF-only, session-only and
session+CSRF — and the CSRF header documented on mutations
only). `node scripts/swagger-smoke.mjs` asserts all of this
against a running built API.
Auth is a server-side session cookie, so "Try it out"
from the docs page cannot log in — use the web UI or a scripted
client (see `docs/guides/user-guide.md`).

Smoke test (verified 13 Dec 2026, 00:22 Dhaka, with PostgreSQL running, after Phase 3):

```bash
node apps/api/dist/main.js   # boots, listens on :3000
curl localhost:3000/api/v1/health/live
# {"status":"ok","checks":{"app":"ok"}} — HTTP 200
curl localhost:3000/api/v1/health/ready
# {"status":"ok","checks":{"app":"ok","database":"ok"}} — HTTP 200
npm run preview --workspace=@borrowbox/web   # serves :5173, HTTP 200
# Browser journey (npm run test:e2e): register → verify via the
# local outbox → edit profile → log out → log in → change password
# → request deletion — passes on desktop Chromium and at mobile
# width (Pixel 7).
```

Failure-mode check (same day, isolated config, no service disrupted):

```bash
DATABASE_URL=postgresql://borrowbox:borrowbox@127.0.0.1:5999/borrowbox \
  node apps/api/dist/main.js
curl localhost:3000/api/v1/health/live   # HTTP 200, {"status":"ok",...}
curl localhost:3000/api/v1/health/ready  # HTTP 503, {"status":"error","checks":{"app":"ok","database":"error"}}
```

## Tests

`npm test` runs Jest in `apps/api` (config: `apps/api/jest.config.js`):

| Suite                                                         | What it proves                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/config/env.validation.spec.ts` (34 tests)                | Valid config accepted with defaults; missing/invalid `DATABASE_URL`, `SESSION_SECRET`, `PORT`, `NODE_ENV`, `WEB_ORIGIN`, `MAX_UPLOAD_BYTES` rejected; short secret rejected in production; placeholder and whitespace-only secrets rejected in production; incomplete `DATABASE_URL`s (missing user/host/database) rejected; `WEB_ORIGIN` with credentials, path, query or fragment rejected; error messages proven not to contain secret values                                                                                                                                                                                                                                                                                                                                                      |
| `test/health.e2e-spec.ts` (2 tests)                           | Real app boot: `GET /health/live` → 200; `GET /health/ready` → 200 with the real database                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `test/health-unavailable.e2e-spec.ts` (3 tests)               | Real `HealthModule` with an unreachable database: `GET /health/ready` → 503; `GET /health/live` → 200; `GET /health/ready` → 503 within the bounded probe time when the database hangs instead of refusing                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `test/test-database-url.spec.ts` (17 tests)                   | Shared test-URL resolver: explicit `TEST_DATABASE_URL` (env or root `.env`), derivation from `DATABASE_URL`, CI case where `DATABASE_URL` already names `borrowbox_test`; refuses blank, malformed, development, shadow, other-database, substring-trap (`borrowbox_test_evil`), remote-host and wrong-protocol targets, and missing URLs; refusal messages proven not to contain the password                                                                                                                                                                                                                                                                                                                                                                                                        |
| `test/global-setup.spec.ts` (4 tests)                         | `globalSetup` refuses development, shadow, remote-host and blank targets without ever invoking the migration command (mocked `execSync` never called)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `test/test-db-setup.spec.ts` (7 tests)                        | Shared guarded test setup: unsafe URL, wrong connected database and incomplete demo fixture are refused before any command runs (injected doubles); happy path passes the validated URL explicitly; run-owned cleanup preserves an unrelated sentinel account and its listing                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `test/listings.e2e-spec.ts` (51 tests)                        | Real app + real database: categories; public search (full-text, filters, pagination, date availability, relevance); create/transition/update/delete rules; slug uniqueness; IDOR; hidden states; booking-terms lock (changed vs unchanged values incl. fee currency, FEE → FREE clears the fee, deterministic approval-vs-edit overlap); image upload/delete/limits/re-encode/EXIF strip/cache headers; availability blocks; my listings; suspended users                                                                                                                                                                                                                                                                                                                                             |
| `test/bookings.e2e-spec.ts` (45 tests)                        | Real app + real database: request validation (dates, rules, duration), self-booking, hidden listings, confirmed-booking and availability-block conflicts, adjacent intervals, overlapping pendings; reads and IDOR (404 for strangers, 401 for guests), pagination and status filter; approve/reject/cancel rules, wrong-actor 403, wrong-state 409, no duplicate events on retries, block-after-request rollback; concurrent overlapping approvals through the real API (exactly one APPROVED, one PENDING, one event); expiry on read, on approve and through the sweep (idempotent), no expired booking under the PENDING filter, and request revalidation after the listing lock (pause/hide/remove winning the race create nothing; request-first stands and its retry returns the same booking) |
| `src/bookings/*.spec.ts` (12 tests)                           | Booking policy machine (transitions, actors, terminal states); DTO metadata regression (value imports, not `import type`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `src/listings/*.spec.ts` + `src/storage/*.spec.ts` (35 tests) | Slug generation; tsquery sanitization (incl. Bangla combining marks); listing policy (transitions, editable statuses, locked/active booking sets); image validation (magic bytes, safe keys) and processing (resize to 1600 px, EXIF strip, truncated/oversized rejection); DTO metadata (value imports, not `import type`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

CI (`.github/workflows/ci.yml`) runs the same checks against a
`postgres:16-alpine` service container, then builds both apps.
The service starts as the `postgres` bootstrap superuser; a setup
step creates the restricted role `borrowbox_ci` (NOSUPERUSER,
NOCREATEDB, NOCREATEROLE) and the `borrowbox_test` +
`borrowbox_test_shadow` databases owned by it, and every test step
runs as that restricted role — never as the superuser.

### Database integration tests (`npm run test:db`)

Runs against the isolated `borrowbox_test` database (never the
development database). `globalSetup` applies the migrations first,
so every run also proves the migration reproduces on a clean
database. All suites run serially (`--runInBand`) because they
share one database and truncate between tests.

| Suite                                             | What it proves                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test/db/database-connectivity.spec.ts` (7 tests) | `SELECT 1` as the app user on the test DB; exactly the 35 tables (18 entities + 4 auth tables + saved items + user blocks); `citext` + `btree_gist` installed; init migration recorded; `startAt` is `timestamptz`; connected user equals the user from the test URL (not hardcoded); connected role is NOSUPERUSER / NOCREATEDB / NOCREATEROLE with LOGIN                                                                             |
| `test/db/database-integrity.spec.ts` (10 tests)   | Duplicate email rejected case-insensitively; duplicate slugs/names; rating 0/6 rejected, 1/5 accepted; one review per reviewer per booking; self-review rejected; end ≤ start rejected (booking + availability block); owner = borrower rejected; booking owner ≠ listing owner rejected (trigger, including a disguised self-booking); negative fee rejected; FK violation; one profile/handover/return/conversation per booking/user |
| `test/db/database-overlap.spec.ts` (9 tests)      | Multiple PENDING coexist; second overlapping approval rejected by the exclusion constraint; adjacent ranges both approve; same dates on different listings OK; rejected/cancelled don't block; cancelling an approval frees dates; READY_FOR_PICKUP, RETURN_REQUESTED and live DISPUTED block; COMPLETED and post-return DISPUTED don't block                                                                                          |
| `test/db/database-concurrency.spec.ts` (1 test)   | Two independent transactions approving overlapping bookings concurrently — exactly one succeeds, the other fails with the exclusion constraint (or, rarely, a PostgreSQL deadlock abort, which preserves the same 1 APPROVED + 1 PENDING invariant and is accepted by the test — see `docs/database/schema.md` / the test comment), DB left with 1 APPROVED + 1 PENDING                                                                |
| `test/db/database-seed.spec.ts` (7 tests)         | Old 40-event history repaired to 38, unrelated history retained, edited event protected. Repeating a fresh seed keeps counts stable. seed refuses `NODE_ENV=production` and a missing `NODE_ENV`; seed refuses a non-local database URL; seeded data passes the three integrity checks (no mismatched owners, no out-of-order dates, no repeated transition) and every booking's last event matches its current status                 |
| `test/db/database-history.spec.ts` (5 tests)      | Soft-deleted listing keeps its bookings; hard-delete of a listing/user with bookings rejected (Restrict); audit log survives actor deletion (actorId null); booking delete cascades only its events                                                                                                                                                                                                                                    |

## Dependency audit

On 12 December 2026 the independent review ran both audits on the
Phase 2 lockfile using npm 11.21.3. The full audit reported 3 high,
21 moderate and 1 low package entries. The counts below use the same
lockfile with development dependencies omitted.

- `npm audit --omit=dev` reported three high entries from one advisory
  (GHSA-ggr8-5vv4-36mx). The entries were `deepmerge-ts`, `@prisma/config`
  and `prisma`. The advisory for `effect` no longer appeared with the
  existing scoped override to 3.22.1.
- `npm ls --omit=dev prisma @prisma/config deepmerge-ts effect` showed
  `@prisma/client@6.19.3` → `prisma@6.19.3` → `@prisma/config@6.19.3`
  → `deepmerge-ts@7.1.5` even though the CLI is declared as a dev
  dependency. This establishes dependency presence. Runtime reachability
  through the API has not been established.
- npm proposed Prisma 7.10.1 as a major upgrade. Review compatibility
  and repeat both audits before deployment. The review kept Prisma 6
  and did not force a major upgrade or override this package.

## Known limitations (final local review)

- The legal pages (Terms, Privacy, Community Guidelines,
  Cookies) are plain-language **drafts needing owner review**
  — each page says so in a visible notice. They are not legal
  advice and have not been lawyer-reviewed.
- Profile, Public profile, My listings and Messages keep text
  loading states instead of skeletons (Phase 9 replaced them
  on Browse, Listing detail, Bookings, Booking detail,
  Notifications, Admin and Saved).
- The mobile header nav wraps at 390px; the page itself has no
  horizontal overflow (verified by the overflow test), but the
  nav is cramped on very narrow phones.
- The Admin page "Done." confirmation after a user action is
  transient — the list refresh unmounts it. The row's status
  text is the durable confirmation.
- Message sending is rate-limited per user **per process, in
  memory** (20 sends per 5 minutes). Two API instances would
  each allow 20 sends; a multi-instance deployment needs a
  shared store (Redis) — out of v1 scope. The service-level
  429 carries no `Retry-After` header (the service cannot set
  response headers).
- Notifications are in-app only: no email, no WebSocket, no
  push. The frontend polls every 30 seconds while a relevant
  page is open.
- No notification is created on cancel, expiry,
  ready-for-pickup or confirm-pickup — the blueprint's
  notification list does not ask for them and there is no enum
  type for them.
- Moderators and admins can read conversations at the service
  level, and their admin UI landed in Phase 8 (dashboard,
  reports, disputes, users, listings, reviews, categories,
  audit log). Dispute resolution landed in Phase 8 too: every
  outcome moves the booking to its documented terminal state.
- Suspending a user does not hide their PUBLISHED listings —
  a moderator must hide each listing individually (no cascade
  in the blueprint). An admin cannot change their own status
  or role, or another admin's (a second admin is needed outside
  the endpoint scope). The Admin page now has restore-to-ACTIVE,
  role-change, category-rename and audit-filter UI (Phase 9),
  and moderators see the Listings tab.
- `scripts/**` is excluded from ESLint: the type-aware rules
  crash on plain `.mjs` files (the `make-moderator` helper and
  the screenshot scripts live there).
- PostgreSQL runs as a locally installed service (`pg_ctlcluster`),
  not via Docker (Docker is not installed on this machine) and not via
  systemd auto-start — after a VM restart, start it with
  `pg_ctlcluster 16 main start` (or `sudo service postgresql start`).
  A VM _replacement_ removes the install and the data directory
  entirely; reinstall with the commands in Setup, recreate the three
  databases (`borrowbox`, `borrowbox_test`, `borrowbox_shadow`),
  re-run `migrate deploy` and `db:seed`. The development data is
  synthetic, so nothing irreplaceable is lost.
  `docker-compose.yml` is preserved for portable development.
- **Prisma engine downloads are blocked by this machine's egress
  proxy** (`binaries.prisma.sh` connections are reset). `npm ci`
  and `prisma generate` work here only because the engine binaries
  were seeded into the fetch-engine cache at
  `~/.cache/prisma` (which survives VM replacements). On normal
  internet (user laptop, GitHub Actions) the postinstall downloads
  them directly and nothing special is needed. Full workaround
  commands: `docs/database/migrations.md`. If the Prisma version
  changes, the cache must be re-seeded for the new engine commit.
- Listings, bookings, handover/return, messaging, reviews,
  admin and dispute resolution are done (Phases 3–8).
  Evidence (booking and report) still has no delete endpoint.
  Booking, review, report and admin writes have no dedicated
  rate limit yet (same as listing writes); no idempotency key
  on booking creation (the frontend disables double-submit,
  and approval is protected by the transaction + exclusion
  constraint). Notifications are in-app only (Phase 7).
- **CORP broke every listing photo (found from the evidence
  screenshots, 2026-12-13 ~01:32 Dhaka):** Helmet's default
  `Cross-Origin-Resource-Policy: same-origin` made the browser
  refuse API-served images embedded by the web app on its own
  origin (different port), so every listing photo — and every
  avatar since Phase 3 — rendered as a broken image. Fixed by
  setting CORP `cross-origin` in `main.ts` (and the e2e helper,
  which mirrors it), with a comment explaining why it is safe
  (owner-only images stay protected by the SameSite=Lax session
  cookie). Regression tests: the listings and avatar e2e tests
  assert the header, and the Playwright journeys assert the
  photos' `naturalWidth` — a broken `<img>` is still "visible"
  to Playwright, so visibility alone would not have caught it.
  Count this as a Phase 4 fix; the Phase 3 avatar rendering was
  affected the same way but was never asserted in a browser.
- Listing PATCH cannot clear an optional field (an emptied field
  keeps its old value). Listing writes have no dedicated rate
  limit yet. An unverified but ACTIVE user can create listings —
  the blueprint does not require verification for that; see
  `docs/listings/listings.md`.
- PostgreSQL full-text search uses the `fullTextSearchPostgres`
  preview feature in Prisma 6.19.3 and a hand-written GIN index;
  the search configuration is `english`, so Bangla terms match as
  exact tokens with no stemming. Avatars are re-encoded and
  EXIF-stripped like listing images; see
  `docs/listings/images.md` and `docs/auth/profiles.md`.
- CI runs install → generate → validate → lint → format check →
  typecheck → setup test DBs (restricted `borrowbox_ci` role) →
  migrate → tests (API unit/e2e + database + frontend + browser
  e2e) → build; the test steps run as the restricted
  `borrowbox_ci` role against a throwaway PostgreSQL service
  container with test-only credentials. The workflow has not yet
  run on GitHub Actions. The full command order was reproduced
  locally with the exact CI role and database names during Phase 9
  (13 Dec 2026): all gates passed, 360 + 39 + 80 tests and a
  Playwright journey of 34 passed / 18 skipped by design, no
  forced-exit or open-handle warnings with
  `--detectOpenHandles`. The workflow seeds the
  CI test database twice: once before the API tests (the
  listings tests and browser journeys assert the seeded
  categories and listings) and again before the browser
  journey, because the database integration tests truncate
  every table. (Since the correction rounds every test entry
  point prepares the validated test database itself through
  the shared guarded setup, so the manual seeding steps are
  no longer load-bearing; the workflow text is kept as the
  Phase 9 record.)
- The production dependency audit still has one unresolved advisory
  across three package entries. See Dependency audit above.
- Prisma's migration diff spuriously generates
  `ALTER TABLE "bookings" ALTER COLUMN "period" DROP DEFAULT;`
  for the generated `period` column; PostgreSQL refuses to drop a
  generated column's default, so that line must be removed by hand
  from any migration that contains it (see
  `docs/database/migrations.md`). It was removed from the Phase 2
  correction migration after proving it fails on a disposable
  database.
- Polymorphic targets (`Notification`/`Report`/`Attachment`/
  `AuditLog` → `targetType`/`targetId`) have no database foreign
  key — integrity is application-layer by design, documented in
  `docs/database/schema.md`.
- The health readiness probe is bounded (2s PostgreSQL connection
  timeout, 3s pool timeout, 3s method ceiling), so a hung database
  returns 503 within ~3s instead of hanging the request. Shutdown
  (`$disconnect`) is likewise bounded and never throws, so a dead
  database cannot block app teardown.
- The booking state machine is defined in the schema (enum) and
  transition legality is enforced by the booking service
  (`docs/bookings/bookings.md`) — the database does not enforce
  transitions, by design (see `docs/database/schema.md`).
- Remaining blueprint gaps after the overnight final review,
  documented rather than faked: no email-change flow, no
  platform-settings management, no admin MFA (re-auth window
  mitigates), account-deletion erasure is an admin/retention
  process rather than self-service, analytics omit activation
  and request conversion (no view tracking exists), the
  Postman collection still covers Phase 1 health endpoints
  only, and success responses use bare payloads instead of
  the §11.1 `{data, meta}` envelope (see
  `docs/decisions/frontend-and-response-shape.md`).

## Roadmap

Per the blueprint §21: Phase 0 Discovery ✓, Phase 1 Foundation ✓,
**Phase 2 Database ✓**, **Phase 3 Auth & Profiles ✓**,
**Phase 4 Listings ✓**, **Phase 5 Booking Engine ✓**, **Phase 6 Handover & Return ✓**,
**Phase 7 Communication ✓**, **Phase 8 Trust & Admin ✓**, **Phase 9 UX Hardening ✓**,
Phase 10 QA & Release ✓ (local; final independent review pending, not deployed).

## Upgrade safety (existing data)

Pause writers, take a verified backup first
(`npm run local:backup`), then run
`npm run prisma:migrate:deploy`. That command first runs
`scripts/check-upgrade.mjs` (read-only) and stops before
migrating if duplicate settings revisions or multiple
pending email changes exist. Reconcile with
`scripts/migration-preflight.sql` (transactional, archives
every conflicting row, never auto-deletes), then rerun.
Direct `prisma migrate deploy` bypasses the check — do not
use it on existing data.
