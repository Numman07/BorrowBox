# BorrowBox — release notes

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
  documented resolutions.
- **Communication (Phase 7):** booking-scoped messages,
  in-app notifications, pickup reminders, 30-second polling.
- **Trust, reporting & admin (Phase 8):** moderated reviews
  (average at 3+ approved), reports with private evidence,
  moderator/admin panel, audit log for every high-impact action,
  user status control (ACTIVE / LIMITED / SUSPENDED) and warnings.
- **UX & accessibility (Phase 9):** saved items, Help & Safety
  page, four legal pages (drafts), toasts, skeletons, keyboard/
  focus handling, WCAG 2.1 AA contrast fixes, admin UI gaps closed.
- **QA & release (Phase 10):** Swagger/OpenAPI at `/api/docs`
  (69 paths, 11 tags), user/admin/deployment guides,
  CONTRIBUTING, SECURITY, three new ADRs, updated ERD/schema,
  these release notes.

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
