# BorrowBox — Start Here (Windows)

This guide runs BorrowBox on your own Windows computer. It costs
nothing and uploads nothing — everything runs locally (127.0.0.1).

> Note: this guide was prepared and tested on Linux. It has not yet
> been run end to end on a real Windows machine, so if a step fails,
> keep the error message for troubleshooting.

## 1. Prerequisites (install once)

1. **Node.js 20 or newer** — LTS from https://nodejs.org
2. **PostgreSQL 16** — https://www.postgresql.org/download/windows/
   Remember the `postgres` password you set during installation.
   Installing pgAdmin alongside is helpful for inspecting the database.
3. **VS Code** (optional, for browsing the code).

Docker is not required; PostgreSQL alone is enough for local use.

## 2. Database setup (once)

Open PowerShell, go to the project folder, and run setup first — it
creates `.env` with its own generated secret password (the password
is never printed):

```powershell
cd "C:\Users\YourName\BorrowBox"
npm run local:setup
```

Then open `.env`, note the password inside `DATABASE_URL`, and create
the database user and databases in PostgreSQL:

```powershell
psql -U postgres
```

```sql
CREATE USER borrowbox WITH PASSWORD '<password from .env>';
CREATE DATABASE borrowbox OWNER borrowbox;
CREATE DATABASE borrowbox_test OWNER borrowbox;
CREATE DATABASE borrowbox_shadow OWNER borrowbox;
\q
```

The app uses its own `borrowbox` user with three separate databases:
the real one, the test one, and Prisma's shadow database. Tests never
touch real data.

Run setup again:

```powershell
npm run local:setup
```

This installs packages (`npm ci`), verifies the connection, and
creates the tables (migrations). It does **not** insert demo data —
that is the right choice for real use.

Demo data is opt-in, for trying things out only:

```powershell
npm run local:setup -- --demo
```

Copy `MFA_ENCRYPTION_KEY` somewhere safe (a password manager). If it
is lost, admin MFA must be set up again.

Check everything is healthy:

```powershell
npm run local:doctor
```

## 3. Running

```powershell
npm run local:start
```

Then open **http://localhost:5173** in your browser.

Demo accounts (local machine only):

- `ayesha.demo@borrowbox.local` / `DemoPass123!`
- `tanvir.demo@borrowbox.local` / `DemoPass123!`
- `nusrat.demo@borrowbox.local` / `DemoPass123!`

To stop: press `Ctrl+C` in the PowerShell window running it, or run
`npm run local:stop` from another PowerShell.

Restarting keeps your listings, bookings, and messages — starting
never deletes data and never re-seeds.

## 4. Making yourself moderator/admin

Register your account on the website first, then:

```powershell
npm run make-moderator -- your@email.com
```

To become admin: first become a moderator, enable MFA (two-factor)
from your profile, then another admin can promote you. The first
admin is exempt from this requirement.

## 5. Backup and restore

```powershell
npm run local:backup
```

This creates a dated backup in `backups\` (database + uploaded photos

- checksum). Secrets from `.env` are not included — store them
  separately.

Restore into a separate database (the live one is untouched):

```powershell
createdb -U postgres borrowbox_restore
npm run local:restore -- backups\borrowbox-2026-... --target-db borrowbox_restore --target-uploads C:\BorrowBox-restore-uploads
```

## 6. Common problems

- **"port already in use"** — a previous server is still running.
  Run `npm run local:stop`, or end Node in Task Manager. If another
  program owns the port, change `PORT` in `.env`.
- **Cannot connect to the database** — check the PostgreSQL service
  is running (Services app, "postgresql") and that the password in
  `.env` matches.
- **No email arrives** — real email is not sent locally.
  Verification/password-reset links are written as files in the
  `MAIL_OUTBOX_DIR` folder.
- **`npm` is not recognized** — close and reopen PowerShell after
  installing Node.js.

## 7. Running tests (optional)

```powershell
npm run test:api
npm run test:db
npm run test:web
```

Tests use only the `borrowbox_test` database.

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
