# BorrowBox

**Borrow what you need. Lend what you own.**

BorrowBox is a community lending platform. People list items they own — a
drill, a tent, a rice cooker — neighbours request them for a few days, the
owner approves, and both sides record the handover and the return. No
payments, no delivery, just borrowing between people who live near each
other.

![BorrowBox home page](docs/screenshots/home.svg)

<p align="center">
  <img src="docs/screenshots/mobile.svg" alt="BorrowBox on mobile" width="260">
</p>

## Features

- **Listings** — publish items with photos, categories, pickup area, rules
  and an optional lending fee; pause, archive or delete any time
- **Search** — PostgreSQL full-text search with category, area and date
  filters, plus saved items
- **Bookings** — request dates, owner approves or rejects, pickup and
  return are confirmed step by step, with a full event timeline
- **No double-booking** — overlapping confirmed bookings are impossible at
  the database level, even under concurrent approvals
- **Messaging** — one conversation per booking, in-app notifications and
  pickup reminders
- **Trust & safety** — reviews after completed bookings, reports with
  private evidence photos, disputes, user blocking
- **Admin panel** — dashboard, moderation queues, dispute resolution,
  category management and an audit log of every staff action
- **Accounts** — server-side sessions, email verification, password reset,
  email change, two-factor authentication (TOTP) for admins, account
  deletion with data holds
- **Support** — help centre, support tickets, platform settings

## Tech stack

| Layer    | Technology                                   |
| -------- | -------------------------------------------- |
| Frontend | React 19, TypeScript, Vite 7, Tailwind CSS 4 |
| Backend  | NestJS 11 (modular monolith), REST `/api/v1` |
| Database | PostgreSQL 16, Prisma 7.10.1                 |
| Testing  | Jest, Supertest, Vitest, Playwright          |
| CI       | GitHub Actions                               |

## Quick start

You need Node.js 20+ and PostgreSQL 16. On Windows, follow
[START-HERE.md](START-HERE.md) — it walks through the whole setup.

```bash
npm ci
cp .env.example .env        # fill in your database URL and secrets
npm run prisma:generate
npm run prisma:migrate:deploy
npm run db:seed             # optional demo data
npm run dev                 # API on :3000, web on :5173
```

Open http://localhost:5173. With the demo seed you can log in as
`ayesha.demo@borrowbox.local` / `DemoPass123!` (local only).

API documentation (Swagger UI) is at http://localhost:3000/api/docs
while the API is running.

For a fresh production database (no demo seed), create the default
categories and the first admin once, after migrating:

```bash
BOOTSTRAP_ADMIN_EMAIL=you@example.com \
BOOTSTRAP_ADMIN_PASSWORD='a-long-unique-password' \
BOOTSTRAP_ADMIN_NAME='Your Name' \
npm run bootstrap:production
```

It refuses to run once an admin exists. Sign in, enroll MFA, then
remove `BOOTSTRAP_ADMIN_PASSWORD` from the environment. See
[docs/launch/production-checklist.md](docs/launch/production-checklist.md).

## How it works

1. An owner lists an item with photos and lending rules.
2. A borrower picks dates and sends a request.
3. The owner approves — the agreed terms are locked from that moment.
4. Owner marks the item ready, borrower confirms pickup.
5. Borrower requests the return, owner inspects and confirms.
6. Both sides can review each other. Problems go to disputes, which a
   moderator resolves.

Booking states: `PENDING → APPROVED → READY_FOR_PICKUP → ACTIVE →
RETURN_REQUESTED → COMPLETED`, with `REJECTED`, `CANCELLED`, `EXPIRED`
and `DISPUTED` along the way. Every transition is checked on the server
and written to the booking's event timeline.

## Project structure

```text
apps/
  api/        NestJS API — auth, users, listings, bookings, messages,
              notifications, reviews, reports, admin, support
  web/        React app — browse, listing detail, my listings,
              bookings, messages, admin panel
e2e/          Playwright browser journeys (desktop + mobile)
docs/         Architecture notes, guides and decision records
scripts/      Local setup, backup/restore, maintenance helpers
```

## Testing

```bash
npm test          # API unit + e2e tests (Jest + Supertest)
npm run test:db   # database integration tests
npm run test:web  # frontend tests (Vitest)
npm run test:e2e  # Playwright journeys against a real API + database
npm run lint
npm run typecheck
npm run build
```

Tests run against an isolated `borrowbox_test` database and never touch
development data. CI runs the same checks on every push.

## Security notes

- Sessions are server-side with HttpOnly cookies; no JWTs in the browser
- CSRF protection on every state-changing request
- Passwords hashed with bcrypt (cost 12); tokens stored hashed, single-use
- Uploads are type-checked by content, re-encoded, and stripped of EXIF
- Private evidence photos are only served to the people involved
- The API connects to PostgreSQL as a least-privilege user, never a
  superuser

See [SECURITY.md](SECURITY.md) for the full picture.

## Documentation

- [START-HERE.md](START-HERE.md) — run it on Windows, step by step
- [docs/guides/user-guide.md](docs/guides/user-guide.md) — using BorrowBox
- [docs/guides/admin-guide.md](docs/guides/admin-guide.md) — moderation
- [docs/database/](docs/database/) — schema, migrations, seed data
- [docs/decisions/](docs/decisions/) — why things are built the way they are
- [CONTRIBUTING.md](CONTRIBUTING.md) — working on the code

## License

Private project — all rights reserved.
