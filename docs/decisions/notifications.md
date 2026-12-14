# ADR: Notifications — persisted in-app, polled, no email/WebSocket

Phase 10 (13 Dec 2026). Blueprint §5.6, §11.5.

## Decision

- **Notifications are persisted rows** (`notifications` table)
  with a type, a polymorphic target and a read flag. They are
  created in the same transaction as the event they announce
  (booking request, approval, rejection, review, report
  resolution, dispute resolution, account warning, pickup
  reminder), so a notification can never exist without its
  event and vice versa.
- **Delivery is in-app only.** The frontend polls
  (`/api/v1/notifications`, every 30 seconds while a relevant
  page is open) and shows a bell with an unread count. There
  is no email, no WebSocket and no push in v1.
- **No notification is created on cancel, expiry,
  ready-for-pickup or confirm-pickup** — the blueprint's
  notification list does not ask for them and there is no enum
  type for them.
- **Pickup reminders** come from an hourly sweep (native
  `setInterval`, unref'd) with a partial unique index
  (`notifications_one_pickup_reminder_per_booking`) so a
  booking gets at most one reminder.
- **Explicit mark-read only.** Reading the list never marks
  anything read — the user marks a notification read
  deliberately.

## Alternatives considered

- **Email notifications:** rejected for v1 — email is
  local-only in this build (SMTP untested against a real
  server), and the blueprint keeps v1 free of external
  services. The mail provider is abstract (`EMAIL_PROVIDER`),
  so email notifications can be added later without touching
  the notification service.
- **WebSocket / push:** rejected for v1 — a long-lived
  connection per user needs infrastructure the free tier does
  not guarantee, and polling every 30 seconds is good enough
  for a lending marketplace where nothing is real-time.
- **Mark-read on view:** rejected — a notification the user
  has not actually read should not be silently cleared.

## Consequences

- A user who is not on the site does not learn about a booking
  request until they return. That is the documented v1
  behaviour, not a bug.
- The 30-second poll is the only background traffic the web
  app makes; it stops when no relevant page is open.
- The message rate limit (20/5min/user) is in-memory and
  per-process — a multi-instance deployment needs a shared
  store before notifications or messaging can scale out.
