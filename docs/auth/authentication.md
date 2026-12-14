# BorrowBox — authentication

Phase 3. Blueprint §5.1, §11.2, §12. All routes under `/api/v1`.
See also `docs/decisions/auth-sessions.md` (why sessions, bcrypt,
CSRF and the custom rate limiter) and `docs/auth/profiles.md`.

## Sessions

Server-side rows (`sessions` table) + cookies. No JWT, no token in
localStorage.

| Cookie              | Flags                                                               | Purpose                                                     |
| ------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------- |
| `borrowbox_session` | HttpOnly, SameSite=Lax, Secure in production, Path=/, 7-day max age | Session token (32 random bytes; only its SHA-256 is stored) |
| `borrowbox_csrf`    | SameSite=Lax, Secure in production, Path=/ (not HttpOnly)           | CSRF token, echoed in the `X-CSRF-Token` header             |

`POST /auth/refresh` rotates both tokens and extends the expiry.
Logout, password change and account-deletion request revoke
sessions. A revoked, expired or non-ACTIVE user's session is
rejected with 401.

## Endpoints

| Method & path                    | Auth    | Purpose                                                                                                                                                                                    |
| -------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `POST /auth/register`            | —       | Create account (displayName, email, password 12–128, `acceptTerms: true`). Auto-logs in. 201 + `{user}`. Duplicate email → 409 `EMAIL_TAKEN`.                                              |
| `POST /auth/login`               | —       | Email + password. 200 + `{user}`. Wrong password, unknown email and non-ACTIVE accounts all return the same generic 401 `INVALID_CREDENTIALS` — the response never says which part failed. |
| `POST /auth/logout`              | Session | Revokes the current session, clears cookies. 200.                                                                                                                                          |
| `POST /auth/refresh`             | Session | Rotates the session and CSRF tokens. 200. The old token is dead immediately.                                                                                                               |
| `POST /auth/forgot-password`     | —       | Always 200 with the same generic message, whether or not the email exists. Sends a reset link only for a known, ACTIVE account.                                                            |
| `POST /auth/reset-password`      | —       | `{token, newPassword}`. Single-use, 1h TTL. Revokes all sessions. Unknown/used/expired → 400 `INVALID_TOKEN`.                                                                              |
| `POST /auth/verify-email`        | —       | `{token}`. Single-use, 24h TTL. Unknown/used/expired → 400 `INVALID_TOKEN`.                                                                                                                |
| `POST /auth/resend-verification` | Session | Sends a fresh verification email and invalidates previous unused tokens. Already verified → 200 "already verified".                                                                        |

Registration, login, forgot-password, reset-password,
verify-email and resend-verification are rate-limited (see the
ADR). Every response carries the blueprint error shape
`{statusCode, code, message, details?, requestId}` and an
`X-Request-Id` header.

## CSRF

Every state-changing request must send the `borrowbox_csrf` cookie
value in the `X-CSRF-Token` header. The header is compared
timing-safely with the cookie, and — when a session exists — with
the hash stored on the session row. Missing or mismatched →
403 `CSRF_TOKEN_INVALID`. Safe methods (GET/HEAD/OPTIONS) are
exempt. The frontend (`apps/web/src/lib/api.ts`) reads the cookie
from `document.cookie` and, if it is absent, first calls
`GET /api/v1/health/live` so the middleware sets one.

## Passwords

bcryptjs, cost 12. Never stored or logged in plaintext. Policy is
length only (12–128 characters, NIST-style); password managers and
pasting are allowed. Login accepts any password up to 128
characters so a wrong-length password does not leak information
through a different error.

## Email

`MailService` is an abstract provider selected by `EMAIL_PROVIDER`:

| Provider                             | Behaviour                                                                                                                                                                |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `local` (default outside production) | Writes one JSON file per email to `MAIL_OUTBOX_DIR` (default `./uploads/outbox`). A developer reads the link from the file. **Refused in production** by env validation. |
| `smtp`                               | nodemailer; requires `SMTP_HOST`, `SMTP_USER` + `SMTP_PASS` together, port 465 = secure. Code-complete, untested against a real server.                                  |
| `disabled` (default in production)   | No-op; logs a warning.                                                                                                                                                   |

Verification links: `${WEB_ORIGIN}/verify-email?token=…`.
Reset links: `${WEB_ORIGIN}/reset-password?token=…`. Mail failure
never fails registration or reset — it is logged.

## Environment variables (Phase 3 additions)

| Variable                                                 | Default                          | Notes                                                    |
| -------------------------------------------------------- | -------------------------------- | -------------------------------------------------------- |
| `EMAIL_PROVIDER`                                         | `local` (dev), `disabled` (prod) | `local` is refused in production.                        |
| `EMAIL_FROM`                                             | —                                | Sender address, e.g. `noreply@borrowbox.local`.          |
| `SMTP_HOST`, `SMTP_PORT` (587), `SMTP_USER`, `SMTP_PASS` | —                                | Only for `smtp`; user/pass must be set together.         |
| `MAIL_OUTBOX_DIR`                                        | `./uploads/outbox`               | Local provider only.                                     |
| `SESSION_TTL_DAYS`                                       | `7`                              | Positive integer. Session cookie max age and row expiry. |

## Roles and guards

`RolesGuard` + `@Roles(...)` exist and are unit-tested, but no
Phase 3 route uses `@Roles` — the first role-gated routes arrive
in Phase 8 (admin/moderator). The guard allows routes without
`@Roles`, fails closed (403 `FORBIDDEN`) without a user or with
the wrong role. Ownership is enforced server-side on every
private route (there is no user-id parameter on private profile
routes, by design — see `docs/auth/profiles.md`).

## Tests

- Unit: password hashing (cost 12, salted uniqueness), token
  generation/hashing/timing-safe compare, rate-limit store
  (window expiry, per-key independence), roles guard, CSRF guard,
  mail providers, avatar image detection, env validation, and a
  DTO-metadata regression spec (see below).
- E2E (`test/auth.e2e-spec.ts`, `test/users.e2e-spec.ts`): the full
  register → verify → login → logout → refresh → reset → delete
  flows, CSRF rejection (including cross-user cookie tossing),
  rate-limit 429, suspension, IDOR (user A cannot read/edit/delete
  user B's private data), avatar upload and its failure modes.
- Frontend: Vitest component tests for the auth forms and the API
  client (CSRF header, error shape); Playwright browser journey
  (desktop full journey + mobile register-to-profile journey).

### The DTO `import type` rule

DTOs used as `@Body()` parameter types **must be value imports,
never `import type`**. With `import type`, the compiled
`design:paramtypes` is `[Function, Object, Object]`, and the
validation pipe either rejects every property ("should not exist",
production build — no registration or login works at all) or
skips validation entirely (ts-jest). This was caught by the e2e
specs in Phase 3 and is guarded by
`src/auth/dto-metadata.spec.ts`, which asserts the runtime
parameter metadata for every controller method. The same rule
applies to every later phase.
