# Security review — Phase 11–14 local completion

Defensive local verification only. No live probes, no offensive
tooling, no real credentials. Target: OWASP ASVS 5.0.0 Level 2
for applicable controls; this is a self-review, not a
certification and not complete coverage.

## Controls verified

| Area           | Control                                                                                                                                                       | Evidence                                   |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| Network        | API and web bind 127.0.0.1 by default (`HOST`)                                                                                                                | env validation, Vite config, doctor output |
| Auth           | Server sessions, HttpOnly cookies, CSRF on mutations, bcrypt cost 12, 72-byte password cap                                                                    | existing suite + Phase 11–12 e2e           |
| Email change   | Password reauth, hashed single-use 24h token, old address valid until confirm, sessions revoked, generic confirm response                                     | phase11-12 e2e                             |
| Admin MFA      | TOTP (otpauth), AES-256-GCM secret encryption, recovery codes hashed + single-use, reuse/throttle, session gate `MFA_REQUIRED`, promotion requires enrollment | phase11-12 e2e                             |
| Authorization  | RBAC + ownership, deny by default, staff-only support notes never returned to members, suspended-owner listings hidden                                        | phase11-12 e2e                             |
| Data integrity | Agreement snapshot + `TERMS_CHANGED`, idempotency keys with conflict detection, audit hash chain with tamper detection                                        | phase11-12 e2e                             |
| Privacy        | Deletion preview/hold/complete with anonymization, dry-run default, blockers for live bookings/open disputes/last admin                                       | phase11-12 e2e                             |
| Files          | Private evidence participant-only, removed evidence never served, magic-byte + re-encode + EXIF strip (existing)                                              | existing suite                             |
| Settings       | Allowlisted keys, optimistic concurrency, history + restore, public endpoint exposes only public fields                                                       | phase11-12 e2e                             |
| Backups        | Timestamped dump + uploads + SHA-256 manifest, restore refuses live DB name and corrupt dumps                                                                 | local drill 2026-12-15                     |

## Residual risks / limitations

- `npm audit` could not run in this environment: the registry
  audit endpoint returned `403 policy_denied`. The known
  deepmerge-ts 7.1.5 advisory (GHSA-ggr8-5vv4-36mx, fixed in
  8.0.0) remains via Prisma 6.19.3; forcing the major upgrade
  needs an owner decision. Do not report the audit as clean.
- Rate limits are per-process; multi-instance deployment needs
  shared storage (launch folder).
- Legacy audit rows (pre-chain) are reported as unchained,
  never silently verified.
- Deletion completion anonymizes the account and removes
  listings/files; historical booking/review/audit records keep
  referential integrity with the anonymized identity. Message
  and review text retention follows docs/database/schema.md.
- Legal pages remain drafts pending owner/lawyer review.
- Windows execution of START-HERE.md is unverified on a real
  Windows host; scripts are cross-platform Node and were
  verified on Linux.

## Review batch 1 update (15 Dec 2026)

- Admin MFA is now mandatory: unenrolled admins are refused
  privileged routes (MFA_ENROLLMENT_REQUIRED); recovery-code
  regeneration needs password + MFA-verified session; TOTP and
  recovery-code consumption are atomic conditional writes.
- Deletion holds block completion; only reviewed PENDING
  requests complete; file cleanup is durable/retryable
  (file_cleanup_tasks).
- UPLOAD_DIR resolves from the repository root for API, seed
  and backup; browser URL is consistently http://localhost:5173
  with loopback binding; setup generates unique DB credentials,
  validates the connection before migrating, and demo seed is
  opt-in (`--demo`).
- Backup verifies every manifest digest; restore refuses
  live/nonempty targets; pg_dump version is reported (use 16).
- scripts/db-roles.sql separates runtime/migrate/backup roles
  and makes audit_logs append-only for runtime; audit verifier
  treats null hashes after the chain start as a break.
- Dependencies: prisma/@prisma/client 6.19.3 is the latest
  stable 6.x; the deepmerge-ts advisory chain enters through
  @prisma/config (CLI tooling), not the deployed API runtime.
  No compatible stable fix exists yet; forcing Prisma 8 RC or
  a deepmerge-ts 8 override is an owner decision. npm audit
  remains blocked in this environment (403 policy_denied);
  reviewer counts: 25 entries full tree, 3 high omit-dev.
