# BorrowBox — remaining limitations (final local review, 14 Dec 2026)

Local verification only. Nothing in this package is independent
approval, hosted CI, deployment or publication clearance.

## Owner / reviewer decisions still needed

- Legal pages (Terms, Privacy, Community Guidelines, Cookies)
  are plain-language drafts. Owner review is outstanding and
  they have not been lawyer-reviewed.
- No deployment has been performed. Hosting/database provider,
  production secrets, real SMTP, HTTPS/HSTS at the edge and
  backup automation are documented, not verified live.
- Hosted GitHub Actions has not run. The restricted-role CI
  evidence in this package is a local reproduction.
- `deepmerge-ts@7.1.5` advisory GHSA-ggr8-5vv4-36mx remains in
  the Prisma dependency chain. It is fixed in 8.0.0 and needs a
  Prisma major-upgrade decision; it was not forced. npm audit
  could not be rerun from this machine because the registry
  audit endpoint is proxy-blocked, so no zero-findings claim is
  made.

## Product gaps documented rather than faked

- Email change: IMPLEMENTED. Platform settings: IMPLEMENTED.
- Admin MFA is implemented and mandatory for admins (TOTP +
  recovery codes); the 15-minute recent-authentication window
  mitigates role changes only.
- Account-deletion erasure is an admin/retention process, not
  self-service. Retention periods are documented; purge
  automation is not implemented.
- Notifications: in-app plus opt-in email (local outbox by
  default; real SMTP NOT VERIFIED). No WebSocket/push.
- Idempotency keys IMPLEMENTED on booking/message creation.
- Analytics include activation/request-conversion rates.
- The Postman collection still covers Phase 1 health endpoints
  only.
- Success responses use bare payloads instead of the blueprint
  §11.1 `{data, meta}` envelope; the deviation and the plain
  controlled-forms/typed-client frontend are recorded in
  `docs/decisions/frontend-and-response-shape.md`.
- The booking calendar shows the 50 most recent borrowed and
  50 most recent lent bookings.
- Evidence attachments have no delete endpoint.
- Suspended users' published listings stay visible until a
  moderator hides each listing.
- Bookings are quantity-one only.
- Polymorphic targets have no database foreign key; integrity
  is application-layer by design.
- Rate limits are per-process in memory; a multi-instance
  deployment needs a shared store.
- Swagger "Try it out" cannot log in because auth uses an
  HttpOnly session cookie; use the web UI or a scripted client.
- Docker Compose is preserved for portable development but was
  not live-tested on this machine (Docker is not installed
  here). Database init scripts only run on an empty volume.

## Verification limits

- Playwright skips are project-specific scenarios that run on
  their intended desktop/mobile project; they are not claimed
  as passes on the other project.
- Keyboard coverage is narrower than the full lifecycle, some
  pages keep text loading states instead of skeletons, and
  automated axe/secret scanning are not part of the local gate
  set.
- README screenshots are not embedded; final screenshots are
  included as package evidence instead.

## Phase 11–14 update (15 Dec 2026)

- Email change, platform settings and admin MFA are now
  implemented and e2e-tested (former MISSING rows closed).
- Postman collection regenerated from live OpenAPI.
- Local backup/restore drill performed; scheduling is manual.
- Still open: legal drafts, hosted CI, real SMTP, Windows
  host verification, npm audit (403 policy_denied here),
  deepmerge-ts advisory via Prisma (owner decision),
  per-process rate limits.

## Review corrections (15 Dec 2026)

Mandatory admin MFA, deletion holds, setup/backup safety,
DB role script, settings/notification/email races, support
paging and axe checks implemented and tested. Still open:
Windows host, hosted CI, real SMTP, legal drafts, npm audit
blocked here, deepmerge-ts/Prisma upgrade decision.

## R2 update (15 Dec 2026)

Notification crash, booking revision race, strict file
deletion, migration preflight, setup/restore consistency,
MFA browser journey fixed; full suite passed twice on fresh
test DB. Still open: Windows, hosted CI, SMTP, legal,
deepmerge-ts decision, npm audit blocked here.

## R5 reconciliation (16 Dec 2026)

- Email change: IMPLEMENTED (request/confirm, hashed token,
  session revocation). Platform settings: IMPLEMENTED
  (allowlist, history, restore). Admin MFA: IMPLEMENTED
  and mandatory for privileged admin routes. Older lines
  above saying otherwise are superseded by this section.
- R4 verification honesty: Round 1 had 3 Web test failures
  and 2 Playwright failures (timeouts); Round 2 passed.
  Round 2 passing does not make Round 1 successful; both
  rounds were NOT fully successful.
- Migration 20261217000000_review_r2: timestamp is a
  sequence label chosen ahead of calendar date. Prisma
  orders migrations lexicographically by folder name, so
  order is correct and deterministic; the future-looking
  date creates no ordering/deployment problem. It must
  NOT be renamed: applied-migration history/checksums in
  existing databases reference this exact name.

## R6 status (16 Dec 2026)

- deepmerge-ts advisory: UNRESOLVED (CLI-only exposure,
  mitigation in dependency-audit.md; local-only operation
  acceptable, do not expose Prisma CLI as a service).
- Real SMTP: NOT VERIFIED. Windows: NOT VERIFIED.
  Hosted CI: NOT VERIFIED. Local suite: VERIFIED (R6
  evidence/round1 and evidence/round2, fresh databases
  with empty-state proof before migrations).
