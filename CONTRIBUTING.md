# Contributing to BorrowBox

Phase 10 (release candidate). This project is built in gated
phases from `BorrowBox_A_to_Z_Product_Blueprint_for_Muse_AI.pdf`
(the blueprint is the single source of truth); contributions
follow the same rules the overnight build used.

## Branch naming

- `phase-N-<short-name>` for a whole phase (e.g.
  `phase-9-ux-accessibility`).
- `feature/<short-name>` for a single feature inside a phase.
- `fix/<short-name>` for a bug fix.
- `docs/<short-name>` for documentation only.
- Never commit directly to `main` and never force-push a shared
  branch.

## Commit style

- One commit per file or unit where practical (the project
  history keeps one commit per file for portfolio readability).
- Subject line: imperative, short, with the area first, e.g.
  `Phase 9: add SaveButton to listing cards`.
- Body: what changed, why, and the test evidence (counts).
- Never commit a secret, a real credential, a `.env` file, or a
  database dump. Synthetic demo passwords are the only
  credentials in the tree, and they are documented as local-only.

## Pull request checklist

- [ ] Scope matches the phase/blueprint section named in the PR.
- [ ] No fake success, no placeholder P0, no hardcoded metric.
- [ ] DTOs used with `@Body`/`@Query` are value imports, never
      `import type` (otherwise validation silently breaks).
- [ ] New write path has: success case, bad input, wrong user,
      wrong role, invalid state, duplicate/retried operation.
- [ ] Migrations are forward-only; never rewrite an applied
      migration, never `db push` or `migrate reset`.
- [ ] `npm ci && npm run lint && npm run format:check &&
npm run typecheck && npm test && npm run test:db &&
npm run test:web && npm run build` all pass locally.
- [ ] Playwright journeys updated when a user-facing flow
      changed (real API + isolated PostgreSQL, not mocks).
- [ ] README/docs updated when behaviour, limits or setup
      changed; known limitations updated honestly.
- [ ] No secret in the diff (run the secret scan in
      `SECURITY.md` before opening the PR).

## Coding conventions

- Strict TypeScript 5.9.3, no `any` without a comment explaining
  why, no `// @ts-ignore`.
- NestJS 11 modular monolith: one module per domain, controller
  → service → Prisma, never trust client-sent `userId`,
  `ownerId`, `status` or `price`.
- React 19 + Vite 7 + Tailwind 4, controlled forms, API field
  errors surfaced inline; every control labelled; focus visible;
  touch targets ≥ 44px.
- Errors use the shared shape `{ statusCode, code, message,
requestId }`; codes are stable strings (e.g.
  `ACCOUNT_NOT_ACTIVE`, `REVIEW_ALREADY_EXISTS`).
- Tests live next to the code they cover (`*.spec.ts`,
  `test/*.e2e-spec.ts`, `e2e/*.spec.ts`, `*.test.tsx`).
  A skipped/blocked/flaky test is not a pass — fix it or
  record it as a known limitation.

## Test requirements

- Every phase ends with the full gates green (see
  `README.md` "Quality gates"): API 360, DB 39 ×6, web 80,
  Playwright 34 passed / 18 skipped by design (Phase 10
  numbers — update them when they change).
- A bug found by a test gets a regression test, not a weaker
  assertion. Never delete an assertion, lower coverage, hide
  an error, or edit an expected result to conceal a bug.
- Database changes are verified twice: fresh disposable
  database, and upgrade from the previous seeded version
  (seed twice, compare counts).

## Reporting a problem

Security issues: see `SECURITY.md` (do not open a public
issue for them). Anything else: open an issue with the exact
steps, the expected and actual result, and the relevant log
lines (sanitized — no tokens, no passwords).
