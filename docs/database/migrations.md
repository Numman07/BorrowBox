# BorrowBox — migrations

Phase 4. Prisma 7.10.1, PostgreSQL 16.

## The workflow

Migrations are version-controlled Prisma migrations. `prisma db push`
is never used as a substitute — it bypasses the migration history
and cannot carry the hand-written SQL this schema needs.

```bash
# Create a new migration (generates SQL, does NOT apply it yet).
# Always use --create-only when the migration will be hand-edited
# (the normal case here): plain `migrate dev` applies immediately
# and, in a non-TTY environment, hangs prompting about the edited
# migration. Apply hand-edited migrations with `migrate:deploy`.
npm run prisma:migrate:dev -- --create-only --name <descriptive-name>

# Apply pending migrations to the development database
npm run prisma:migrate:deploy

# Show migration status (applied / pending / drift)
npm run prisma:migrate:status

# Validate the schema without touching a database
npm run prisma:validate

# Regenerate the Prisma Client after a schema change
npm run prisma:generate

# Open Prisma Studio (database browser)
npm run prisma:studio
```

All root scripts pass `--config apps/api/prisma.config.ts`
explicitly (Prisma 7 reads connection URLs from that config, not
from schema.prisma), so they must be run from the repository root.

## Applied migrations

| Migration                                                   | Contents                                                                                                                                                                                                                                                    |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `20261212154142_init`                                       | All 18 entities, all enums, all indexes, extensions (`citext`, `btree_gist`), the generated `period` column on `bookings`, 10 CHECK constraints, the booking-overlap exclusion constraint.                                                                  |
| `20261212162335_add_target_types_and_booking_owner_trigger` | Adds `REPORT` and `DISPUTE` to the `TargetType` enum, and the `bookings_listing_owner_match` trigger (booking owner must match listing owner). Forward-only: the init migration is never rewritten.                                                         |
| `20261212170001_auth_sessions_and_tokens`                   | Phase 3: `DeletionRequestStatus` enum and the four auth tables (`sessions`, `email_verification_tokens`, `password_reset_tokens`, `account_deletion_requests`) with their indexes. The spurious `period` DROP DEFAULT line was removed by hand (see below). |
| `20261213003000_add_listing_fulltext_index`                 | Phase 4: hand-written GIN index on `to_tsvector('english', title                                                                                                                                                                                            |     | ' ' |     | description)` for listing search. No schema change — Prisma cannot express this index (`@@fulltext`is unsupported on PostgreSQL), so the migration is SQL only. See`docs/listings/search.md`. |

Phase 5 added no migration: the booking engine uses the
Phase 2 `bookings`/`booking_events` tables and the Phase 4
full-text index as they are.

Later phases added migrations up to 15 in total. The latest,
`20261214230000_add_booking_returned_at` (independent-review
regression fix), adds `bookings.returned_at`, backfills it
from the owner-confirmed return record or the original
`completed_at` for legacy completed/disputed rows, and scopes
the overlap exclusion constraint to bookings with
`returned_at IS NULL` so a post-return dispute never blocks
dates while a live dispute still does. All earlier migrations
are unchanged.

## Hand-edited SQL in the migration

Prisma cannot express CHECK constraints or exclusion constraints,
and cannot create a generated column by altering an existing one,
so `20261212154142_init/migration.sql` was edited by hand after
`migrate dev --create-only` generated it:

1. **Extensions first** (top of the file):
   `CREATE EXTENSION IF NOT EXISTS "citext";` and
   `CREATE EXTENSION IF NOT EXISTS "btree_gist";`. Both are trusted
   extensions — the database owner can install them; no superuser
   or CREATEDB privilege is needed.
2. **Generated column** in the `bookings` CREATE TABLE:
   `"period" tstzrange GENERATED ALWAYS AS (tstzrange("start_at",
"end_at", '[)')) STORED`. PostgreSQL cannot ALTER a column into
   a generated one, so this must be in the CREATE TABLE.
3. **CHECK constraints and the exclusion constraint** appended at
   the end of the file (see `docs/database/schema.md` for the full
   list, `docs/decisions/booking-overlap-strategy.md` for the
   exclusion design).

## The `period` DROP DEFAULT trap

Prisma's migration diff cannot model the generated `period`
column, so every `migrate dev` diff spuriously generates:

```sql
ALTER TABLE "bookings" ALTER COLUMN "period" DROP DEFAULT;
```

That line must be **removed by hand** from any migration that
contains it. PostgreSQL refuses to drop the default of a generated
column, so applying the migration as generated fails — proven on a
disposable database during the Phase 2 correction pass (the
migration failed with the line present; the column stayed
`GENERATED ALWAYS`). Removing it is safe: the generation
expression _is_ the column's default by design, and the exclusion
constraint keeps working on the generated values. The correction
migration `20261212162335_...` had the line removed before it was
applied; future migrations must be checked for it too.

**Editing rule for future migrations:** create with
`prisma migrate dev --create-only --name <name>`, edit the SQL,
then apply with `prisma migrate deploy` (non-interactive).
`migrate dev` without `--create-only` prompts about edited
migrations and will hang waiting for input when there is no TTY —
it once hung for over 2 minutes in this project for exactly that
reason. `migrate deploy` applies the edited file as-is.

After editing, always run `prisma migrate status` and the database
test suite (`npm run test:db`) — the suite asserts the constraints
exist and fire.

## Shadow database

The schema declares `shadowDatabaseUrl = env("SHADOW_DATABASE_URL")`.
`prisma migrate dev` uses the shadow database to compute schema
diffs instead of creating a temporary database. That is what lets
the runtime application user have **no CREATEDB privilege**: the
shadow database is created once, by hand, and owned by the
application user.

```bash
# As the postgres superuser (once, per machine):
CREATE DATABASE borrowbox_shadow OWNER borrowbox;
REVOKE CONNECT ON DATABASE borrowbox_shadow FROM PUBLIC;
GRANT CONNECT ON DATABASE borrowbox_shadow TO borrowbox;

# In .env:
SHADOW_DATABASE_URL=postgresql://borrowbox:<password>@localhost:5432/borrowbox_shadow
```

`migrate deploy` does not use the shadow database — only
`migrate dev` does — but the schema requires the variable to be
set for `prisma generate` and `prisma validate` as well (Prisma
resolves every `env()` reference in the schema).

## Setup commands

Full setup is in the README. The short version, local apt install:

```bash
pg_ctlcluster 16 main start          # PostgreSQL must be running first
sudo -u postgres psql <<'SQL'
CREATE USER borrowbox WITH LOGIN PASSWORD '<strong-password>'
  NOSUPERUSER NOCREATEDB NOCREATEROLE;
CREATE DATABASE borrowbox OWNER borrowbox;
CREATE DATABASE borrowbox_test OWNER borrowbox;
CREATE DATABASE borrowbox_shadow OWNER borrowbox;
REVOKE CONNECT ON DATABASE postgres FROM borrowbox;
REVOKE CONNECT ON DATABASE template1 FROM borrowbox;
SQL
npm ci
npm run prisma:migrate:deploy        # development database
npm run db:seed                      # development seed data
```

Verify with:

```bash
npm run prisma:migrate:status
# Database schema is up to date!
```

## Reproducibility

The migration was verified on two independent empty databases:

- `borrowbox` (development) — applied with `migrate deploy`,
  status "up to date".
- `borrowbox_test` (integration tests) — applied by the test
  suite's `globalSetup` (`apps/api/test/db-global-setup.js`),
  which runs `migrate deploy` before every `npm run test:db`.
  Every run of the suite is a fresh reproducibility check.

## Non-destructive recovery

- **Never run `prisma migrate reset` or `db push --force-reset`
  against a database that holds real data.** Those commands drop
  tables. They are test-database-only operations, and even there
  the test suite prefers `migrate deploy` + `TRUNCATE`.
- **If a migration fails halfway:** Prisma records migrations in
  `_prisma_migrations`. A failed migration leaves its row without
  `finished_at`. Fix the cause, then either re-run
  `migrate deploy` (it retries the failed migration) or, if the
  migration itself is wrong, mark it rolled back with
  `prisma migrate resolve --rolled-back <name>` and create a
  corrected follow-up migration. Never edit an already-applied
  migration's SQL.
- **If the schema drifts from the migrations** (`migrate status`
  reports drift): do not hand-edit the database to match. Create a
  new migration that brings the schema to the desired state.
- **Losing the PostgreSQL installation** (e.g. a VM replacement
  wipes `/var/lib/postgresql`): reinstall PostgreSQL 16, recreate
  the user and the three databases from the commands above, re-run
  `migrate deploy` and `db:seed`. The home directory
  (`~/workspace`, `~/.cache`) survives, so the project and the
  Prisma engine cache survive; only the database contents need
  rebuilding. Development data is synthetic — nothing irreplaceable
  is lost. A production database would need a real backup strategy;
  that is out of scope for Phase 2.

## Prisma engine downloads on proxied machines

On a machine whose egress goes through a proxy that resets
connections to `binaries.prisma.sh`, `npm ci` can fail at the
`@prisma/engines` postinstall step (the engine binaries cannot be
downloaded), and `prisma generate` can fail the same way. This
machine is one such machine; normal internet (user laptop, GitHub
Actions) is unaffected. Workaround, verified on this machine:

```bash
# 1. Install without running the failing postinstall:
npm ci --ignore-scripts

# 2. Download the two engine binaries with curl (resumable):
COMMIT=c2990dca591cba766e3b7ef5d9e8a84796e47ab7  # Prisma 6.19.3 engines
PLATFORM=debian-openssl-3.0.x
curl -L --retry 3 --retry-all-errors -C - -o libquery_engine.so.node.gz \
  "https://binaries.prisma.sh/all_commits/$COMMIT/$PLATFORM/libquery_engine.so.node.gz"
curl -L --retry 3 --retry-all-errors -C - -o schema-engine.gz \
  "https://binaries.prisma.sh/all_commits/$COMMIT/$PLATFORM/schema-engine.gz"
gunzip libquery_engine.so.node.gz schema-engine.gz

# 3. Seed the fetch-engine cache in the home directory (persists
#    across VM replacements). Cached files use the LOGICAL names
#    libquery-engine / schema-engine, each with a sibling .sha256
#    file containing ONLY the 64-char hex hash, no trailing newline:
CACHE=~/.cache/prisma/master/$COMMIT/$PLATFORM
mkdir -p "$CACHE"
cp libquery_engine.so.node "$CACHE/libquery-engine"
cp schema-engine "$CACHE/schema-engine"
printf '%s' "$(sha256sum "$CACHE/libquery-engine" | awk '{print $1}')" > "$CACHE/libquery-engine.sha256"
printf '%s' "$(sha256sum "$CACHE/schema-engine" | awk '{print $1}')" > "$CACHE/schema-engine.sha256"

# 4. Re-run the postinstall; it restores the binaries from the cache:
node node_modules/@prisma/engines/scripts/postinstall.js
```

After the cache is seeded, plain `npm ci` and `prisma generate`
work. If the Prisma version changes, the cache must be re-seeded
for the new engine commit hash (find it in
`node_modules/@prisma/engines/package.json`, dependency
`@prisma/engines-version`).

## CI

GitHub Actions (`.github/workflows/ci.yml`) runs against a
`postgres:16-alpine` service. The service starts as the `postgres`
bootstrap superuser, and a setup step
(`apps/api/scripts/ci-setup-test-db.mjs`) creates the restricted
role `borrowbox_ci` (NOSUPERUSER, NOCREATEDB, NOCREATEROLE) and
the `borrowbox_test` + `borrowbox_test_shadow` databases owned by
it. All test steps run as `borrowbox_ci`. CI then runs, in order:
`npm ci`, `prisma generate`, `prisma validate`, `lint`,
`format:check`, `typecheck`, setup test DBs, `migrate deploy`,
unit + e2e tests, database integration tests, and both builds.
Generate runs before lint/typecheck because the generated Prisma
Client types are needed. The full order was reproduced locally
with the exact CI role and database names during the Phase 2
correction pass (12 Dec 2026): all gates passed, 60 + 38 tests,
and the API suite was also run with `--detectOpenHandles`
with no forced-exit or open-handle warnings.
