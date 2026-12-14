# BorrowBox — security

Phase 10 (release candidate). Threat model, controls, reporting
process and deployment checklist. Blueprint §12, §14, §15.

## Threat model

BorrowBox is a free community lending marketplace: strangers
list items, request them, meet in person, and review each other.
The main risks are:

1. **Account takeover** — stolen session or password, or a
   reset/verification token that can be guessed or reused.
2. **Unauthorized access (IDOR)** — reading or changing another
   user's booking, message, listing, report or evidence.
3. **Booking fraud** — double-booking the same item, approving
   an overlap, or forging a handover/return record.
4. **Abuse of trust** — fake listings, unsafe items, harassment,
   fake reviews, or a moderator abusing the admin panel.
5. **Data exposure** — exact home addresses, phone numbers,
   private evidence photos, or credentials leaking through
   logs, error messages, backups or the repository.
6. **Denial of service** — unbounded uploads, message floods,
   or expensive queries.

Out of scope for v1: payments/escrow, insurance, delivery,
native apps, automated ID verification, mandatory paid APIs.

## Controls implemented

- **Auth:** server-side sessions (SHA-256 hash of a 32-byte
  random token, 7-day TTL, rotation on refresh), HttpOnly
  `SameSite=Lax` cookies, Secure in production; bcryptjs cost
  12; verification tokens 24h, reset tokens 1h, single-use,
  timing-safe compare, generic errors (no user enumeration).
  See `docs/decisions/auth-sessions.md`.
- **CSRF:** double-submit + session binding — the
  `borrowbox_csrf` cookie must be echoed in `x-csrf-token`
  and match the session row's stored hash; missing cookie on
  an authenticated request fails closed (403).
- **Authorization:** deny-by-default. Roles USER / MODERATOR /
  ADMIN; ownership checks on every write; moderators read
  conversations but cannot write; admins cannot change their
  own status/role or another admin's. Every high-impact admin
  action writes exactly one `AuditLog` row in the same
  transaction.
- **Account states:** ACTIVE / LIMITED (read-only, can log in)
  / SUSPENDED (cannot log in, sessions revoked) /
  DELETION_PENDING (session rejected). Warnings send an
  `ACCOUNT_WARNING` notification plus an audit row.
- **Booking integrity:** GiST exclusion constraint
  `bookings_no_overlapping_confirmed` over a generated
  half-open `tstzrange` (proven by a real two-transaction
  concurrency test); approve locks the listing then the
  booking and rechecks overlap/blocks/status; a trigger
  enforces booking owner = listing owner; state transitions
  are enforced by the booking policy machine.
- **Uploads:** JPEG/PNG/WebP only, magic-byte validation,
  ≤ 5 MB, max 8 per listing/booking/report, sharp re-encode
  - EXIF strip for listing/evidence images, random storage
    names, private evidence routes (reporter/staff only,
    `Cache-Control: private, no-store`). Avatars are NOT
    re-encoded or EXIF-stripped — documented limitation.
- **Privacy by default:** exact home address and phone are
  never exposed; only an approximate area is shown. Listing
  photos are public by design; booking/report evidence is
  private.
- **Rate limits:** register 5/hr/IP, login 5/15min/IP,
  forgot 5/hr, reset 10/hr, verify 10/hr, resend 5/hr,
  messages 20/5min/user (in-memory, per process — a
  multi-instance deployment needs a shared store).
- **Headers & transport:** Helmet (CSP disabled for the API,
  CORP `cross-origin` so the web app can load public images),
  CORS limited to `WEB_ORIGIN` with credentials, request IDs
  on every response, structured error shape with stable codes.
- **Secrets:** never committed. `.env` is gitignored; the
  secret scan below is part of every phase gate. Session
  secret must be ≥ 32 chars in production; placeholder and
  whitespace-only secrets are rejected at startup.
- **Database:** least-privilege application user
  (LOGIN/NOSUPERUSER/NOCREATEDB/NOCREATEROLE), separate
  shadow/test databases, restricted `borrowbox_ci` role in CI
  that cannot create extensions or databases.

## Remaining risks (honest list)

- Avatar EXIF is not stripped (see above).
- Message rate limiting is per-process in-memory; a
  multi-instance deployment would allow 20 sends per instance.
- No dedicated rate limit on listing/booking/review/report/
  admin writes beyond the auth limits; no idempotency key on
  booking creation (the frontend disables double-submit and
  approval is transaction-protected).
- Polymorphic targets (`Notification`/`Report`/`Attachment`/
  `AuditLog`) have no database foreign key — integrity is
  application-layer by design.
- Suspended users' PUBLISHED listings stay visible until a
  moderator hides each one individually.
- `deepmerge-ts@7.1.5` advisory GHSA-ggr8-5vv4-36mx remains
  (fixed in 8.0.0; needs a Prisma major-upgrade decision).
- SMTP is untested against a real server; email is local-only
  in this build. The local mail outbox must never be enabled
  in production (`EMAIL_PROVIDER=local` is rejected there).
- Demo accounts (`DemoPass123!`) are seeded for local use
  only — they must be disabled or re-passworded before any
  real deployment (see the deployment checklist).

## Reporting a security issue

Do **not** open a public issue. Contact the project owner
directly with: what you found, the exact steps, the impact,
and (if you have one) a fix suggestion. Do not include real
credentials or personal data in the report. The owner will
acknowledge, fix, and disclose after the fix is verified.

## Secret scan (run before every release)

```bash
grep -rInE "sk-[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----|xox[baprs]-[A-Za-z0-9-]{10,}" \
  --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=dist \
  --exclude-dir=coverage apps e2e package.json package-lock.json
# Expect: no matches. Only synthetic test passwords exist.
```

## Deployment checklist

- [ ] `NODE_ENV=production`, `SESSION_SECRET` ≥ 32 random
      chars (new, never the demo value).
- [ ] `EMAIL_PROVIDER=smtp` with real SMTP credentials, or
      `disabled` — never `local`.
- [ ] Demo accounts disabled or re-passworded; no seeded
      account keeps `DemoPass123!`.
- [ ] Database user is the least-privilege application user;
      superuser credentials are not in any app config.
- [ ] `WEB_ORIGIN` is the real web origin (no wildcard).
- [ ] Cookies Secure in production (HTTPS only).
- [ ] Uploads directory is outside the web root, not served
      directly; backups exclude it or encrypt it.
- [ ] `npm ci`, migrations, seed (first run only) and both
      builds verified on the deployment target.
- [ ] Health endpoints monitored (`/api/v1/health/live`,
      `/api/v1/health/ready`).
- [ ] Rollback plan ready: previous release archive +
      `migrate down` is NOT supported — roll back by restoring
      the previous database backup and redeploying the previous
      build (see `docs/deployment.md`).
