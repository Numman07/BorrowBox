# ADR: Architecture — modular monolith

Phase 10 (13 Dec 2026). Blueprint §4, §21.

## Decision

BorrowBox is a **modular monolith**: one repository, one API
process (NestJS 11), one web app (React 19 + Vite 7), one
PostgreSQL 16 database — with strict module boundaries inside
the API (one module per domain: auth, listings, bookings,
reviews, reports, messages, notifications, saved, admin,
health, storage, mail, database) and a REST API under `/api/v1`.

## Alternatives considered

- **Microservices** (one service per domain): rejected. The
  product is a single-team community app; the booking flow
  (approve → handover → return → review) is one transaction
  across domains, and splitting it would trade a local
  function call for network calls, distributed transactions
  and separate deployments — with no team or scale need.
- **Serverless functions**: rejected for the same reason, plus
  the hourly expiry/reminder sweeps and the in-memory rate
  limiter need a long-lived process.
- **Monolith without module boundaries**: rejected — the
  blueprint's phase structure maps 1:1 to modules, and the
  boundaries are what let a phase be reviewed, tested and
  replaced independently.

## Consequences

- Cross-domain work (approve a booking → event + notification
  in one transaction) is a local database transaction, not a
  saga. The exclusion constraint and the booking-owner trigger
  live in the same database as the code that relies on them.
- A module can be extracted later if it ever needs to scale
  alone: the module boundary (controller → service → Prisma)
  is the seam. The message rate limiter and the notification
  sweeps are the first things that would need a shared store
  (Redis) in a multi-instance deployment — documented in
  `SECURITY.md` and the README.
- One deployable unit means one rollback unit (previous archive
  - database backup, see `docs/deployment.md`).
