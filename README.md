# BorrowBox

Community borrowing platform — borrow useful items from people in your
community instead of buying them. People list items they own, others request
them for a defined period, owners approve, and both sides record handover
and return.

> **Status: Phase 1 — Foundation COMPLETE.** The monorepo, PostgreSQL 16,
> API health endpoints, web landing shell, automated tests, lint/typecheck/
> build gates and CI are done and verified. No business features exist yet:
> no auth, listings, bookings, messaging or admin. Those arrive in
> Phases 2–10 per the blueprint.

## Stack

| Layer    | Technology                                                                | Version                      |
| -------- | ------------------------------------------------------------------------- | ---------------------------- |
| Frontend | React + TypeScript + Vite + Tailwind CSS                                  | React 19, Vite 7, Tailwind 4 |
| Backend  | NestJS + TypeScript (modular monolith)                                    | NestJS 11                    |
| Database | PostgreSQL (+ Prisma from Phase 2)                                        | PostgreSQL 16                |
| Quality  | ESLint 10 (flat config), Prettier, TypeScript strict, Jest 29 + Supertest | TS 5.9 (see note)            |
| CI       | GitHub Actions                                                            | —                            |

**TypeScript note:** TypeScript 7 is installed globally on this machine, but
NestJS 11, Prisma and Vite tooling are built and tested against TypeScript
5.x. This repo therefore pins **TypeScript 5.9.3** everywhere. Do not upgrade
to TypeScript 7 until the framework tooling supports it.

## Prerequisites

- Node.js 20+ and npm 10+ (developed with Node 24.22.1, npm 10.9.4)
- PostgreSQL 16 (see setup below)
- No Docker, paid API, paid email or paid hosting is required.

## Repository layout

```text
borrowbox/
├── apps/
│   ├── api/                  # NestJS API — src/main.ts, src/app.module.ts
│   │   └── src/
│   │       ├── config/       # env.validation.ts — fail-fast env checks
│   │       └── health/       # /health/live and /health/ready
│   └── web/                  # React + Vite app — src/App.tsx landing shell
├── .github/workflows/ci.yml # install → lint → format check → typecheck → test → build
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
sudo -u postgres psql -c "CREATE USER borrowbox WITH LOGIN PASSWORD '<strong-random-password>' NOSUPERUSER NOCREATEDB NOCREATEROLE;"
sudo -u postgres psql -c "CREATE DATABASE borrowbox OWNER borrowbox;"
sudo -u postgres psql -c "REVOKE CONNECT ON DATABASE postgres FROM borrowbox;"
sudo -u postgres psql -c "REVOKE CONNECT ON DATABASE template1 FROM borrowbox;"
pg_ctlcluster 16 main start   # the package's auto-start is denied in this VM
pg_lsclusters                 # cluster 16/main must show "online" on 5432

# Verify the application user's privileges (all three must be f):
sudo -u postgres psql -tAc "SELECT rolname, rolsuper, rolcreatedb, rolcreaterole, rolcanlogin FROM pg_roles WHERE rolname='borrowbox';"
# Expected: borrowbox|f|f|f|t
# Verify connectivity as the application user (TCP + password):
PGPASSWORD='<strong-random-password>' psql "postgresql://borrowbox@localhost:5432/borrowbox" -tAc "SELECT 1, current_user, current_database();"
# Expected: 1|borrowbox|borrowbox
#
# VM restarts: PostgreSQL lives outside the home directory, so a VM
# replacement removes the install and the data directory. Reinstall
# with the commands above (the database has no business data in
# Phase 1 — no tables exist yet), then start it with
# `pg_ctlcluster 16 main start`. After an ordinary reboot (no VM
# replacement) the same start command is enough.
#
# Then set DATABASE_URL in .env to the application user (never the
# postgres superuser):
# DATABASE_URL=postgresql://borrowbox:<strong-random-password>@localhost:5432/borrowbox
#
# Path B — Docker Compose (portable; needs Docker)
# 1. Set the bootstrap (administrator) credentials in your shell:
export POSTGRES_BOOTSTRAP_USER=borrowbox_admin
export POSTGRES_BOOTSTRAP_PASSWORD='<a-strong-random-password>'
# 2. Start the container (port bound to 127.0.0.1 only):
docker compose up -d postgres
# 3. Create the least-privilege application user inside the container:
docker compose exec postgres psql -U "$POSTGRES_BOOTSTRAP_USER" -d borrowbox -c "CREATE USER borrowbox WITH LOGIN PASSWORD '<app-password>' NOSUPERUSER NOCREATEDB NOCREATEROLE;"
docker compose exec postgres psql -U "$POSTGRES_BOOTSTRAP_USER" -d borrowbox -c "ALTER DATABASE borrowbox OWNER TO borrowbox;"
# 4. Point the API at the application user in .env (DATABASE_URL above).
# The container's data lives in the named volume `pgdata`, so the
# database survives `docker compose down`.
#
# Your laptop (Postman, pgAdmin, Docker): Docker IS installed on your
# laptop, so use Path B there even though this machine uses Path A.
# - Postman: import `docs/postman/BorrowBox-Phase1.postman_collection.json`
#   and run the two health requests (liveness, readiness). The
#   `baseUrl` variable defaults to `http://localhost:3000`.
# - pgAdmin: register a server with Host `localhost`, Port `5432`,
#   Maintenance database `borrowbox`, Username `borrowbox`, and the
#   application password from your `.env` (the one in `DATABASE_URL`).
#   That works for both Path A and Path B — the Docker port is bound
#   to 127.0.0.1, so pgAdmin connects to localhost either way.

# 4. Start both apps
npm run dev        # API on :3000, web on :5173
```

## Environment variables

| Variable                      | Default                 | Notes                                                                                      |
| ----------------------------- | ----------------------- | ------------------------------------------------------------------------------------------ |
| `NODE_ENV`                    | `development`           | `development` \| `test` \| `production`                                                    |
| `PORT`                        | `3000`                  | API port                                                                                   |
| `WEB_ORIGIN`                  | `http://localhost:5173` | CORS allowlist (single bare http(s) origin — no credentials, path, query or fragment)      |
| `DATABASE_URL`                | — (required)            | PostgreSQL connection string; must include a user, a host and a database name              |
| `SESSION_SECRET`              | — (required)            | Min 32 chars in production; placeholders and whitespace-only values rejected in production |
| `POSTGRES_BOOTSTRAP_USER`     | — (compose only)        | Docker Compose bootstrap superuser name; required, never committed                         |
| `POSTGRES_BOOTSTRAP_PASSWORD` | — (compose only)        | Docker Compose bootstrap superuser password; required, never committed                     |
| `POSTGRES_DB`                 | `borrowbox`             | Database name created by Docker Compose on first start                                     |
| `UPLOAD_DIR`                  | `./uploads`             | Local upload storage                                                                       |
| `MAX_UPLOAD_BYTES`            | `5242880`               | 5 MB per file                                                                              |
| `MAX_IMAGES_PER_LISTING`      | `8`                     | Per listing                                                                                |
| `BOOKING_MAX_DAYS`            | `30`                    | Max borrowing duration                                                                     |
| `EMAIL_PROVIDER`              | `disabled`              | Email is disabled for local MVP                                                            |
| `EMAIL_FROM`                  | —                       | Only used when a provider is configured                                                    |

All variables are validated at API startup — the API refuses to start with
a clear error list instead of running misconfigured. Validation error
messages name the variable and the rule only; they never include the
supplied value, so a secret can never leak through an error message, a
log line or a startup crash report.

## Scripts

| Command                                   | What it does                                   |
| ----------------------------------------- | ---------------------------------------------- |
| `npm run dev`                             | API + web together (concurrently)              |
| `npm run dev:api` / `npm run dev:web`     | One app only                                   |
| `npm run build`                           | Production builds for both apps                |
| `npm run lint`                            | ESLint (root, API, web)                        |
| `npm run typecheck`                       | `tsc --noEmit` for both apps                   |
| `npm run format` / `npm run format:check` | Prettier write / check                         |
| `npm test`                                | Jest + Supertest (API health + env validation) |

## API

Base URL: `http://localhost:3000/api/v1`

| Endpoint            | Purpose                                                                                                |
| ------------------- | ------------------------------------------------------------------------------------------------------ |
| `GET /health/live`  | Process is running (no dependency checks)                                                              |
| `GET /health/ready` | Process is running **and** PostgreSQL answers `SELECT 1`; returns 503 when the database is unreachable |

No other endpoints exist yet. Auth, listings, bookings and admin arrive in
later phases.

## Web

Landing shell at `http://localhost:5173` — hero, the eight launch
categories, how-it-works, and safety guidance, plus a live API status badge
that calls `/api/v1/health/live` (it honestly shows "API offline" when the
API is not running). No buttons pretend to work: nothing here submits a form
or claims a feature exists.

## Quality gates (all verified in Phase 1)

```bash
npm ci              # clean install — 735 packages, exit 0
npm run lint        # ESLint 10, type-aware — clean
npm run typecheck   # API + web — clean
npm test            # Jest + Supertest — 3 suites, 39 tests, all pass
npm run build       # nest build + vite build — both pass
npm run format:check # Prettier — clean
```

Smoke test (verified 12 Dec 2026, 21:24 Dhaka, with PostgreSQL running):

```bash
node apps/api/dist/main.js   # boots, listens on :3000
curl localhost:3000/api/v1/health/live
# {"status":"ok","checks":{"app":"ok"}} — HTTP 200
curl localhost:3000/api/v1/health/ready
# {"status":"ok","checks":{"app":"ok","database":"ok"}} — HTTP 200
npm run dev --workspace=@borrowbox/web   # serves :5173, HTTP 200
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

| Suite                                           | What it proves                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/config/env.validation.spec.ts` (34 tests)  | Valid config accepted with defaults; missing/invalid `DATABASE_URL`, `SESSION_SECRET`, `PORT`, `NODE_ENV`, `WEB_ORIGIN`, `MAX_UPLOAD_BYTES` rejected; short secret rejected in production; placeholder and whitespace-only secrets rejected in production; incomplete `DATABASE_URL`s (missing user/host/database) rejected; `WEB_ORIGIN` with credentials, path, query or fragment rejected; error messages proven not to contain secret values |
| `test/health.e2e-spec.ts` (2 tests)             | Real app boot: `GET /health/live` → 200; `GET /health/ready` → 200 with the real database                                                                                                                                                                                                                                                                                                                                                        |
| `test/health-unavailable.e2e-spec.ts` (3 tests) | Real `HealthModule` with an unreachable database: `GET /health/ready` → 503; `GET /health/live` → 200; `GET /health/ready` → 503 within the bounded probe time when the database hangs instead of refusing                                                                                                                                                                                                                                       |

CI (`.github/workflows/ci.yml`) runs the same suite against a
`postgres:16-alpine` service container, then builds both apps.

## Dependency audit

`npm audit` and `npm audit --omit=dev` cannot run on this machine: the
egress proxy denies the audit endpoint with
`403 Forbidden — POST https://registry.npmjs.org/-/npm/v1/security/audits/quick
not permitted by policy (zz_managed_internal_spaces_package_registries)`,
and there is no direct internet route to bypass it. The same check was
therefore run against the OSV database (which mirrors the GitHub
Advisory Database that `npm audit` itself uses), querying all 764
name@version pairs in the lockfile.

Result: **5 moderate findings remain, all in development-only
dependencies** (test runner file discovery and the NestJS CLI). No
production dependency is affected, so `npm audit --omit=dev` would
report 0.

| Package            | Advisory            | Issue                                                              | Fix available                                                                      |
| ------------------ | ------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| `glob@7.2.3`       | GHSA-c6wh-w8c3-cv3g | Absolute `ignore` pattern bypass when `root`/`cwd` contains braces | glob 14.0.6 — needs Jest 30 (breaking)                                             |
| `glob@13.0.7`      | GHSA-c6wh-w8c3-cv3g | Same as above                                                      | glob 14.0.6 — needs @nestjs/cli to move off glob 13 (breaking)                     |
| `glob@13.0.7`      | GHSA-qxr8-q827-836c | `ignore` patterns lack the brace-expansion limit (DoS)             | glob 14.0.6 — same as above                                                        |
| `minimatch@10.2.6` | GHSA-c859-jr93-m5j4 | `escape()` output matches more/less than the literal input         | minimatch 11.0.8 — glob 13 requires minimatch 10, so this needs glob 14 (breaking) |
| `minimatch@10.2.6` | GHSA-g3hv-75wg-m249 | DoS via globparts amplification                                    | minimatch 11.0.1 — same as above                                                   |

One compatible fix was applied: `glob` for `@nestjs/cli` is pinned to
**13.0.7** via a scoped `overrides` entry in the root `package.json`
(`"@nestjs/cli": { "glob": "13.0.7" }`), which fixes GHSA-3g3m-2fjr-6pw4
(AbortSignal cancellation bypass). The override is scoped to the CLI
only, so Jest keeps its glob 7.2.3. The remaining five cannot be fixed
without a breaking framework upgrade (Jest 29 → 30, or glob 13 → 14),
so they are documented here instead of patched around.

Impact: these packages run only on the developer's machine (finding
test files, scaffolding CLI commands). Exploiting them needs
attacker-controlled file paths with braces in a local development
checkout, and they never run in production or handle user data. No
action is needed for Phase 1; revisit when Jest 30 or glob 14 is
adopted.

## Known limitations (Phase 1)

- PostgreSQL runs as a locally installed service (`pg_ctlcluster`),
  not via Docker (Docker is not installed on this machine) and not via
  systemd auto-start — after a VM restart, start it with
  `pg_ctlcluster 16 main start` (or `sudo service postgresql start`).
  A VM _replacement_ removes the install and the data directory
  entirely; reinstall with the commands in Setup (the Phase 1 database
  has no tables, so nothing of value is lost). `docker-compose.yml`
  is preserved for portable development.
- No Prisma schema, migrations or seed data yet — Phase 2.
- No business features yet — auth, listings, bookings, messaging,
  reviews, admin all arrive in later phases.
- CI runs install → lint → format check → typecheck → test → build;
  the test job uses a throwaway PostgreSQL service container with
  test-only credentials.
- `npm audit` cannot run on this machine (egress proxy blocks the
  audit endpoint); the equivalent OSV check found 5 remaining
  moderate dev-only findings — see Dependency audit above.
- The health readiness probe is bounded (2s per-layer PostgreSQL
  timeouts, 3s method ceiling), so a hung database returns 503
  within ~3s instead of hanging the request.

## Roadmap

Per the blueprint §21: Phase 0 Discovery ✓, **Phase 1 Foundation ✓**,
Phase 2 Database, Phase 3 Auth & Profiles, Phase 4 Listings, Phase 5
Booking Engine, Phase 6 Handover & Return, Phase 7 Communication,
Phase 8 Trust & Admin, Phase 9 UX Hardening, Phase 10 QA & Release.
Phase 2 does not start until Phase 1 is approved.
