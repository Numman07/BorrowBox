# Dependency audit

## Current status (31 Dec 2026) — advisory resolved

Prisma, @prisma/client and @prisma/adapter-pg are pinned to
exactly 7.10.1. The installed chain is prisma@7.10.1 ->
@prisma/config@7.10.1 -> deepmerge-ts@8.0.2, so advisory
GHSA-ggr8-5vv4-36mx (fixed in deepmerge-ts 8.0.0) no longer
applies. Verified with `npm ls deepmerge-ts`. The npm audit
endpoint is still proxy-blocked (403) in this environment, so
no fresh audit count is claimed. Never upgrade to
`prisma@latest` (8.x is a different product line).

## R6 status (historical)

Advisory: GHSA-ggr8-5vv4-36mx in deepmerge-ts.
Installed: deepmerge-ts 7.1.5, transitive only, via
@prisma/config (Prisma CLI tooling chain:
prisma -> @prisma/config -> deepmerge-ts). Not a direct
dependency and not imported by application runtime code.
Fixed upstream in deepmerge-ts 8.0.0, which requires a
newer @prisma/config / Prisma major line. Prisma is pinned
at 6.19.3 (latest stable 6.x at last check); forcing the
major upgrade was not done — it needs its own reviewed
upgrade. Residual risk: CLI-time only, accepted and
documented, not concealed. npm audit endpoint is blocked
in the build environment (403), so a fresh audit count
could not be produced here; reviewer reported 3 high
entries in this one chain (prisma, @prisma/config,
deepmerge-ts). No other dependencies were blindly upgraded.

## R5 update

Chain verified: @borrowbox/api -> prisma@6.19.3 ->
@prisma/config@6.19.3 -> deepmerge-ts@7.1.5 (exact pin).
Not reachable from application runtime code; Prisma CLI
tooling only. An npm override to deepmerge-ts 8.0.0 was
attempted in R5 (top-level and nested under
@prisma/config); npm did not apply it to the pinned
transitive tree in this environment, so the override was
reverted rather than forcing an unverified tree. Safe fix
requires a reviewed Prisma/@prisma/config upgrade that
ships deepmerge-ts >=8. Mitigation until then: run Prisma
CLI only in trusted local/CI environments, never expose
it as a service, do not feed it untrusted config.

Status: UNRESOLVED. Deployment restriction: local/CI
CLI use only until a reviewed Prisma upgrade ships
deepmerge-ts >= 8.
