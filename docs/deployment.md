# BorrowBox — deployment guide

Final local review (14 Dec 2026). Local setup is verified; the
free-tier deployment path is documented but **not** live-tested
on a provider — no deployment has been performed and no
provider credentials exist. Blueprint §17, §23.

## What is verified

- Clean install from the lockfile (`npm ci`) on a fresh copy
  of the release archive, then generate, lint, format check,
  typecheck, both production builds and the web test suite —
  all exit 0 with no `.env` present.
- Full gates, fresh-database migration, upgrade from the
  Phase 2 fixture, restricted-role CI reproduction, live smoke
  test and the complete browser journey — all on this machine
  (see `reports/phase-10.md` for the exact evidence).
- Production build startup locally: `node apps/api/dist/main.js`
  boots and answers `/api/v1/health/live` (200) and
  `/api/v1/health/ready` (200 with a live database, 503 without).

## Local production run

```bash
npm ci
npm run prisma:generate
npm run prisma:migrate:deploy   # applies the 14 migrations, forward only
npm run db:seed                  # first run only; idempotent
npm run build                    # nest build + vite build
node apps/api/dist/main.js       # API on :3000
npm run preview --workspace=@borrowbox/web   # web on :5173
```

Environment (see `.env.example`): `NODE_ENV=production`,
`PORT`, `WEB_ORIGIN`, `DATABASE_URL`, `SHADOW_DATABASE_URL`,
`TEST_DATABASE_URL`, `SESSION_SECRET` (≥ 32 random chars),
`EMAIL_PROVIDER` (`smtp` or `disabled` — never `local` in
production), SMTP settings, `UPLOAD_DIR`, `MAX_UPLOAD_BYTES`.

## Free-tier deployment (documented, not performed)

The blueprint (§17) allows a free-tier provider for a demo if
its current limits allow it. The architecture needs:

- **PostgreSQL 16** with `citext` + `btree_gist` extensions,
  three databases (`borrowbox`, `borrowbox_test`,
  `borrowbox_shadow`) and the least-privilege application user.
  The application never connects as a superuser.
- **API process** (Node 24) running `node apps/api/dist/main.js`
  with `NODE_ENV=production`.
- **Web static hosting** for the Vite build (`apps/web/dist`),
  pointed at the API's `WEB_ORIGIN`.
- **Persistent volume** for `UPLOAD_DIR` (listing/evidence/
  avatar files) and for the local mail outbox if `local` is
  ever used in development — never in production.
- **HTTPS** in front of both, with Secure cookies (the app
  sets Secure in production).

Steps for a provider (generic — adapt to the provider's
current free tier):

1. Create the PostgreSQL service; note the connection string.
2. Create the application user and the three databases; run
   the bootstrap SQL from `README.md` (Setup, Path A) once.
3. Deploy the API build with the production environment
   variables; run `prisma migrate deploy` as a controlled
   release step (never `migrate dev` against production).
4. Seed only on first install (`npm run db:seed`); afterwards
   the seed is idempotent but must not reset demo roles.
5. Deploy the web build; set `WEB_ORIGIN` to the web URL.
6. Set the web Content-Security-Policy header at the host /
   reverse proxy (correction C; the preview server already
   sets it locally — see `docs/decisions/security-headers.md`).
   Replace `https://api.example.com` with the real API origin:

   ```text
   Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://api.example.com; connect-src 'self' https://api.example.com; font-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'
   ```

   The API itself serves no CSP (it returns JSON only, never
   HTML) and Swagger UI (`/api/docs`) stays CSP-free because
   swagger-ui needs inline scripts.

7. Verify: `/api/v1/health/live` 200, `/api/v1/health/ready`
   200, web 200, Swagger at `/api/docs` 200.
8. Disable or re-password the demo accounts
   (`DemoPass123!`) before anyone real registers.

What still needs provider credentials: the provider account
itself, the database password, the SMTP credentials, and the
`SESSION_SECRET`. None of these exist in this repository.

## Rollback

- **Migrations are forward-only.** `prisma migrate down` is
  not supported. A bad release is rolled back by:
  1. Restoring the previous database backup (taken before the
     release's migration ran).
  2. Redeploying the previous release archive (the previous
     `checkpoints/phase-NN.zip`).
  3. Verifying health + the smoke checks in `reports/phase-10.md`.
- **Always back up before a release**: `pg_dump` the
  `borrowbox` database and keep the previous build archive.
  Test the restore procedure before any real user launch
  (blueprint §17).
- A forward fix is preferred when the schema did not change:
  deploy the fixed build without touching the database.

## Incident response

1. **Health check fails** — check the database first
   (`/api/v1/health/ready` distinguishes app vs database).
   A dead database returns 503 within ~3s (bounded probe).
2. **Bad data / abuse** — use the admin panel (warn/limit/
   suspend, hide/remove listings) and the audit log to see
   what staff did. See `docs/guides/admin-guide.md`.
3. **Secret leaked** — rotate it immediately (new
   `SESSION_SECRET` invalidates all sessions — every user is
   logged out), revoke the old value everywhere, and check
   the secret scan in `SECURITY.md`.
4. **VM replacement / host loss** — this machine's PostgreSQL
   lives outside the home directory, so a VM replacement
   wipes it. Reinstall with the README Setup commands,
   recreate the three databases, `migrate deploy` + `db:seed`.
   Development data is synthetic; production data must come
   from backup.
