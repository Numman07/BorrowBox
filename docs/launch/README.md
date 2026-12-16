# Future launch folder (not provisioned)

Nothing here is live. This folder records what a future public
launch would need, so the decision stays with the owner.

## Owner decisions required before any launch

- Domain name and hosting provider (must be free or explicitly
  approved paid).
- HTTPS certificate and HSTS policy.
- Live SMTP provider and sender domain (SPF/DKIM/DMARC).
- Production secrets: session secret, MFA_ENCRYPTION_KEY
  (generate fresh; never reuse local keys), database password.
- Object/file storage for uploads, or a persistent volume.
- Backup schedule, off-site copy and restore drills.
- Monitoring, error reporting and uptime checks.
- Legal review of Terms/Privacy/Guidelines/Cookies (currently
  drafts) by a qualified reviewer.
- Shared rate-limit storage if more than one API instance runs.
- Admin MFA enrollment for every administrator before launch.

## Rollback plan

1. Stop the new release; keep the database untouched.
2. Redeploy the previous tagged build.
3. Migrations are forward-only: if a migration must be undone,
   restore the pre-launch backup into a fresh database and
   point the previous build at it.
4. Verify health, login, listing search and one booking journey
   before reopening traffic.

## Environment template

Use `.env.example` as the template. Production differences:
`NODE_ENV=production`, `HOST` behind a reverse proxy only,
`EMAIL_PROVIDER=smtp` with real credentials in the host's secret
store (never in git), `COOKIE_SECURE=true`, and a dedicated
least-privilege database role.
