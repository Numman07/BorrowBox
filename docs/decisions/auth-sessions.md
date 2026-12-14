# ADR: Authentication — server-side sessions, bcrypt, CSRF, local mail

Phase 3 (12 Dec 2026). Blueprint §5.1, §11.2, §12.

## Decision

- **Sessions are server-side rows + HttpOnly cookies, not JWTs.**
  A `sessions` table row holds the SHA-256 hash of a 32-byte random
  token, a CSRF token hash, expiry, last use, revocation and the
  last password proof (`authenticated_at`). The browser holds
  `borrowbox_session` (HttpOnly, SameSite=Lax, Secure in
  production, 7-day TTL). `POST /auth/refresh` rotates the token
  and the CSRF token and extends the expiry. Logout and password
  change revoke rows; a revoked or expired row is rejected.
  Rotation is one atomic transaction: the old row is revoked by a
  conditional update, so two concurrent rotations cannot both
  succeed (correction C).
- **Passwords use bcryptjs, cost 12** (the blueprint's bcrypt
  fallback). Argon2id was considered and rejected for Phase 3: it
  needs a native build on every target (the developer laptop, CI,
  this VM), and bcryptjs is pure JavaScript, already in the tree,
  and cost 12 is strong for this product. If a future review wants
  Argon2id, the `PasswordService` is the single place to change.
  bcrypt silently truncates its input at 72 bytes, so new
  passwords are rejected above 72 UTF-8 bytes (correction C) —
  a SHA-256 pre-hash was rejected because it would break every
  stored hash. Login verification is unchanged, so existing
  credentials keep working.
- **Verification and reset tokens are claimed atomically**
  (correction C): the token row is consumed by a conditional
  update inside the transaction that applies the change, so two
  concurrent uses of one token cannot both succeed. Mail-provider
  errors are logged generically — never with the recipient address
  or the provider's raw exception.
- **Admin role changes need a recent password proof**
  (correction C, blueprint §12.1): the acting admin's session
  must have authenticated within the last 15 minutes, or the
  change is refused with 403 `REAUTH_REQUIRED`. The target's
  sessions are revoked after the change, so an old session never
  silently inherits increased privileges.
- **CSRF is double-submit + session binding.** The `borrowbox_csrf`
  cookie (not HttpOnly, SameSite=Lax, Secure in production) must be
  echoed in the `X-CSRF-Token` header on every state-changing
  request, compared timing-safely. When a session exists, the header
  must additionally match the session row's stored CSRF hash, so a
  planted cookie from another origin cannot be combined with a
  victim's session (cookie tossing). Safe methods are exempt. A
  missing CSRF cookie on an authenticated request fails closed
  (403) until re-login.
- **Rate limiting is a custom in-memory sliding-window guard**, not
  @nestjs/throttler. The store is injectable so a Redis store can
  replace it later without touching the routes. Limits: login 5/15
  min (per IP and per email), register 5/hour per IP, forgot/reset/
  verify/resend 5–10/hour per IP. 429 carries code `RATE_LIMITED`
  and a Retry-After header and never says which key was exhausted.
  Added by correction C (§12.5): listing search 120/min per IP,
  uploads (listing images, avatar, booking and report evidence)
  60/min per IP, report creation 10/min per IP.
- **Mail is an abstract provider.** `EMAIL_PROVIDER` selects
  `local` (JSON files in `MAIL_OUTBOX_DIR`, default
  `./uploads/outbox`), `smtp` (nodemailer) or `disabled`. Local is
  refused in production by env validation, so a verification link
  can never be written to disk on a production host. SMTP is
  code-complete but untested against a real server (no credentials
  exist); never claim delivery. Mail failure never fails
  registration or password reset — it is logged.
- **Registration auto-logs in; email starts unverified.** Unverified
  users can log in (the blueprint does not forbid it, and no Phase
  3 action is gated on verification). Verification and reset tokens
  are 32 random bytes, SHA-256 hashed at rest, single-use, 24h /
  1h TTL; a new token invalidates previous unused ones. Unknown,
  used and expired tokens return the same generic 400.
- **Password change rotates the current session and revokes the
  others.** Reset revokes all sessions and creates none. Sensitive
  changes require re-authentication (current password).
- **Account deletion is a request, not an erasure.** DELETE
  /users/me (current password + optional reason) creates an
  `account_deletion_requests` row (PENDING), sets the account
  DELETION_PENDING, revokes all sessions and logs the user out.
  Actual erasure/anonymisation is a later admin/retention process.

## Consequences and known limits

- The rate-limit store is per-process: two API instances do not
  share counters. Multi-instance deployment needs the Redis store.
- The client IP is `request.ip`; no trust-proxy is configured.
  Behind a proxy, the proxy must be configured or the IP key is
  the proxy's address. This is a deployment task, not a Phase 3
  code change.
- Avatar EXIF is **not** stripped: no re-encoder (sharp) is in the
  tree, and adding a native dependency was out of scope. Images are
  validated by magic bytes, size-limited and stored under random
  names, but metadata survives. Recorded as a limitation; a
  re-encode step belongs in Phase 4's upload work.
- Email change is **not implemented**: the blueprint has no endpoint
  for it, and it is a sensitive change needing its own verification
  flow. Later phase.
- The 409 `DELETION_ALREADY_REQUESTED` branch in the users service
  is unreachable over HTTP: session validation rejects
  non-ACTIVE users before the service runs, so a DELETION_PENDING
  user gets 401 first. It stays as defense-in-depth; the API
  behaviour is correct.
- The frontend uses plain React controlled forms with API field
  errors, not React Hook Form / Zod / TanStack Query. The forms are
  small (≤5 fields), the API already returns field-level errors,
  and the extra dependencies bought nothing here. Revisit if a
  later phase adds complex forms.

## Alternatives considered

- **JWT access + refresh tokens:** rejected. Server-side sessions
  give instant revocation (password change, suspension, deletion),
  which the blueprint requires, without a revocation list that
  reintroduces server state anyway.
- **Argon2id:** rejected for this phase (native build risk); see
  above.
- **@nestjs/throttler:** rejected; the custom guard is ~80 lines,
  the store is swappable, and it avoids a second Redis-shaped
  dependency for a single-process v1.
