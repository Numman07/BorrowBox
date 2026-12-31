# Production launch checklist

Status as of 31 Dec 2026. Nothing here has been deployed yet; this
is the list to work through, in order, before BorrowBox goes live.

## Before deploying

- [ ] Legal pages reviewed by the owner (terms, privacy, community
      guidelines, cookies). They are drafts until then.
- [ ] Decide the Prisma upgrade: the pinned Prisma 6.19.3 (latest
      6.x) carries the deepmerge-ts 7.1.5 advisory through
      `@prisma/config`. It is CLI-only and not reachable at runtime.
      The fix is exactly Prisma 7.10.1 (7.0-7.10.0 still ship the
      vulnerable version). Never install `prisma@latest` — the 8.x
      line is a different product and breaks this stack. Upgrade in
      its own change with the full test suite, or accept the
      CLI-only risk in writing.
- [ ] Production bootstrap: the seed and make-moderator scripts
      refuse production, so a fresh hosted database has no
      categories and no first admin. A small production-safe
      bootstrap (categories + first-admin promotion, no demo
      users) must be built before launch.
- [ ] Single-origin deployment: auth cookies/CSRF assume web and
      API share a host. Split free-tier domains break login.
      Use a same-origin `/api` rewrite proxy (recommended), or
      subdomains of one owned domain.
- [ ] Confirm no demo accounts exist in the production database
      (the seed refuses to run outside local development, but a
      copied database would carry them).
- [ ] Choose hosting (see "Free hosting" below) and a domain.

## Environment

- [ ] `NODE_ENV=production`
- [ ] `DATABASE_URL` for the least-privilege app user (never a
      superuser), with `citext` and `btree_gist` extensions enabled
- [ ] `WEB_ORIGIN` set to the real https origin of the web app
- [ ] `MFA_ENCRYPTION_KEY` generated fresh, stored in a password
      manager, never in the repository
- [ ] `SESSION_SECRET` set (32+ random characters)
- [ ] `EMAIL_PROVIDER=smtp` with real SMTP credentials; STARTTLS is
      required by the provider code. Send a real verification and
      password-reset email and confirm delivery before launch.
- [ ] `UPLOAD_DIR` on persistent storage (uploads must survive
      restarts and redeploys)
- [ ] `HOST`/`PORT` as the platform requires

## Platform

- [ ] HTTPS everywhere; HSTS is already sent by the API
- [ ] `TRUST_PROXY=1` behind exactly one trusted proxy, then
      verify client IPs in rate limiting (without this, all
      visitors share one rate-limit bucket); `HOST=0.0.0.0` on PaaS
- [ ] Swagger UI is disabled in production automatically
- [ ] Health checks wired to `/api/v1/health/live` and
      `/api/v1/health/ready`
- [ ] Backups scheduled (`npm run local:backup` or the platform's
      database backups) and one restore actually tested
- [ ] Logs collected; they contain request IDs, not secrets
- [ ] Single API instance, or a shared rate-limit store if scaled
      out (rate limits are per-process today)

## After deploying

- [ ] Register, verify email, list an item, book it from a second
      account, complete handover and return on the live site
- [ ] Enroll MFA for every admin and moderator account (staff tools
      are blocked without it)
- [ ] Check security headers and cookie flags on the live origin
- [ ] Confirm the demo accounts cannot log in

## Free hosting

The app needs three pieces: a Node process for the API, PostgreSQL
16, and static hosting for the web build, plus persistent upload
storage. Free tiers change often; verify current limits before
choosing. Typical shapes that fit:

- Web build on a static host (Cloudflare Pages, Netlify, Vercel
  free tiers) with `VITE_API_URL` pointing at the API origin.
- API on a small container/free web service (Render, Fly.io,
  Railway-style platforms). Watch for sleep-on-idle and ephemeral
  disks — uploads need a persistent volume or object storage.
- PostgreSQL on a managed free tier (Neon, Supabase-style) with the
  required extensions enabled.

Recommended $0 demo shape (checked Dec 2026, re-verify limits at
sign-up): Vercel Hobby for the web build with an `/api` rewrite
proxy (same-origin cookies, 120 s proxy timeout covers cold
starts) + Render free web service for the API (sleeps after
15 min idle, ephemeral disk, SMTP ports 25/465/587 blocked — use
Resend port 2587 or Brevo 2525) + Neon free PostgreSQL (no expiry,
unlike Render's 30-day free database). Uploads stay ephemeral on
that shape — demo only until persistent/object storage is added.
Exact steps depend on the chosen providers and are done only with
the owner's accounts and approval.
