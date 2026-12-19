# BorrowBox — READ ME FIRST

## 1. Project overview

BorrowBox is a free community item-lending marketplace: owners
list items, borrowers request dates, owners approve/reject,
handover and return are recorded, then both sides review.
Reports, disputes, notifications, saved items, moderation,
user blocking, booking calendar, analytics and admin audit
are included. Payments/escrow, insurance, delivery, native
apps and automated ID verification are out of v1.

Note on this file: earlier packages (through R3) did not
include READ-ME-FIRST.md — the guide was START-HERE.md
(Bangla) plus README.md. This file was added in R4 to close
that gap; nothing was lost.

## 2. Architecture

npm workspaces monorepo. React web app, NestJS modular
monolith REST API under /api/v1, PostgreSQL database via
Prisma. Server-side sessions with cookies (no JWT).

## 3. Technology stack

React 19, Vite 7, Tailwind 4, NestJS 11, Prisma 6.19.3,
PostgreSQL 16, TypeScript 5.9, Node ^20.19 || ^22.13 || >=24.

## 4. Prerequisites

Node.js (above), PostgreSQL 16, npm. Docker optional.

## 5. Local installation

```powershell
cd BorrowBox
npm run local:setup
```

This creates .env with a generated secret (never printed).
Open .env, read the DATABASE_URL password, then create the
database user and databases (section 7), then rerun setup.
Demo data is opt-in: `npm run local:setup -- --demo`.

## 6. Environment configuration

See .env.example. Required: DATABASE_URL, SESSION_SECRET,
CSRF_SECRET, MFA_ENCRYPTION_KEY (admin MFA), UPLOAD_DIR.
SMTP settings optional; without them mail goes to a local
outbox folder. Never commit a real .env.

## 7. Database setup and migrations

```sql
CREATE USER borrowbox WITH PASSWORD '<password from .env>';
CREATE DATABASE borrowbox OWNER borrowbox;
CREATE DATABASE borrowbox_test OWNER borrowbox;
CREATE DATABASE borrowbox_shadow OWNER borrowbox;
```

Migrations: `npm run prisma:migrate:deploy` — this first
runs a read-only upgrade check and stops if conflicting
legacy rows exist. On existing data: pause writers, take a
verified backup (`npm run local:backup`), reconcile with
scripts/migration-preflight.sql if stopped, then rerun.
Do not run prisma migrate deploy directly on existing data.

## 8. Start the application

```powershell
npm run local:doctor
npm run local:start
```

Open http://localhost:5173

## 9. Run tests

```powershell
npm run test:api
npm run test:db
npm run test:web
npx playwright test
npm run lint
npm run typecheck
npm run build
```

## 10. Security features and limitations

Server sessions, CSRF guard, bcrypt password hashing,
mandatory admin MFA (TOTP + recovery codes), RBAC +
ownership checks (deny by default), rate limiting
(per-process — see security-review.md), upload validation
(magic bytes, re-encode, EXIF strip), audit hash chain,
idempotency keys, booking revision guard. Limitations:
rate limits are per API process, legal pages are drafts,
real SMTP and Windows are NOT VERIFIED.

## 11. Known limitations

See remaining-limitations.md in the package and
docs/ in the source. Headlines: not production-ready,
no payments, quantity-one lending only, Windows/hosted
CI/real SMTP not verified, deepmerge-ts advisory in the
Prisma CLI chain (see dependency-audit.md).

## 12. Final verification results

R6: full suite twice on fresh test databases.
API 452/452, DB 40/40, web 93/93, Playwright
43 passed / 21 skipped (skipped are not counted as
passed). See evidence/round1/ and evidence/round2/ in the package
(logs plus test-evidence.md summary).

## 13. Shut down safely

```powershell
npm run local:stop
```

Then close the terminal. Data stays in PostgreSQL and
the uploads folder; back up with `npm run local:backup`.

## R5 note

R4 Round 1 had 3 Web and 2 playwright timeout failures;
Round 2 passed. Both rounds were not fully successful.
Migration 20261217000000_review_r2 is a sequence label;
Prisma orders lexicographically, order is correct, and
the folder must not be renamed (applied history).
