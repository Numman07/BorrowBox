# Browser journeys (Playwright)

`npm run test:e2e` builds both apps, then runs these specs
against the real API and the isolated `borrowbox_test`
database (prepared by the shared guarded setup — see
`apps/api/test/test-db-setup.ts`). Two projects run every
spec: `chromium` (desktop) and `mobile` (Pixel 7). A test
that belongs to one project skips itself on the other, so
the skip count is expected: each skipped scenario runs on
its intended project.

## How each journey signs in (follow-up F4)

There are two sign-in methods, chosen deliberately:

- **UI register/login** — the journey drives the real
  registration and login forms. This proves the auth UI end
  to end, including verification through the local mail
  outbox. It is rate-limited by design (register/login share
  a 5-per-IP budget), so only the journeys that exist to
  prove auth use it.
- **Fixture session** — the spec seeds a user row and a
  server-side session row directly in the test database
  (the same rows the login endpoint writes: SHA-256 token
  hashes, expiry) and injects the real `borrowbox_session`
  (HttpOnly) and `borrowbox_csrf` cookies into the browser
  context. No protection is weakened: every request still
  passes the session and CSRF guards with real cookies. This
  keeps non-auth journeys fast and inside the auth rate
  limits.

| Spec                      | Sign-in method    | What it proves                                                                                                                          |
| ------------------------- | ----------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `auth.spec.ts`            | UI register/login | Register → verify via outbox → profile → logout → wrong-password error → login → change password → deletion request                     |
| `auth-mobile.spec.ts`     | UI register       | The auth forms at phone width                                                                                                           |
| `listings.spec.ts`        | UI register       | Create/publish/search a listing through the UI                                                                                          |
| `listings-mobile.spec.ts` | UI register       | Listing creation at phone width                                                                                                         |
| `bookings.spec.ts`        | Fixture session   | Request/approve/reject/cancel journeys for owner and borrower                                                                           |
| `handover.spec.ts`        | Fixture session   | Ready-for-pickup, confirm pickup/return, evidence                                                                                       |
| `communication.spec.ts`   | Fixture session   | Booking messages, notifications, saved items                                                                                            |
| `admin.spec.ts`           | Fixture session   | Dashboard, dispute resolution, staff-only gate, phone layout, keyboard queue pagination + failure recovery                              |
| `ux.spec.ts`              | Fixture session   | Toasts, skeletons, keyboard/focus, contrast-critical pages, overflow checks                                                             |
| `full-journey.spec.ts`    | Fixture session   | Complete lifecycle (list → request → approve → handover → return → review), negative permissions, dispute + moderation with audit check |
| `responsive.spec.ts`      | Fixture session   | Guest and member pages at tablet (768), laptop (1280) and desktop (1920) widths: heading renders, no horizontal overflow                |

Fixture users use unique timestamped `@borrowbox.local`
addresses and each spec cleans up exactly the rows it
created. Leftover rows from an interrupted run are unrelated
data: the global setup preserves them (it never deletes by
domain), and the specs assert on their own fixtures, not on
global totals.
