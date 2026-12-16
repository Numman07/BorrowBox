# BorrowBox security review (R6)

Verified by the existing automated suites (452 API tests
incl. negative authorization/IDOR cases, 40 DB tests,
93 web tests, 43 browser journeys), run twice on fresh
databases for R6. Areas covered: authentication, sessions,
CSRF, bcrypt hashing, admin MFA, input validation (DTOs),
SQL injection (Prisma parameterized + safe tsquery), XSS
(React escaping), IDOR/ownership, upload validation,
private evidence access, booking integrity (exclusion
constraint + revision guard), transactions, account
deletion with holds, error handling, secret handling
(no secrets in package; .env excluded).

## Rate limiting — honest limitation

Rate limits are per API process (in-memory). With multiple
API instances, each instance enforces its own limit, so the
effective limit multiplies by instance count. This does NOT
provide distributed protection. Supported deployment today
is a single API instance. Multi-instance deployment requires
a shared store (e.g. Redis) — NOT implemented, requires
external infrastructure.

## Email / SMTP

Configuration is validated at startup; credentials come only
from environment variables and are never logged or returned.
Delivery failures are recorded (attempts/claim), never
reported as sent. Local outbox mode is verified by tests.
Real SMTP delivery: NOT VERIFIED (no real credentials used).

## Windows

Scripts use Node (scripts/local.mjs) and cross-platform
path handling; no Unix-only shell commands in npm scripts.
Actual Windows execution: NOT VERIFIED.
