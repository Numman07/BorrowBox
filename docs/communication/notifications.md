# Notifications (Phase 7)

Blueprint §5.6, §15. In-app notifications, persisted in the
database and polled by the frontend (every 30–60 seconds while
a relevant page is open). No email, no WebSocket, no Redis,
no paid queue — the app must not depend on any of those.

No new tables were needed in Phase 7: `Notification` comes
from Phase 2 (`type` is one of the seven `NotificationType`
values, `title` ≤200, `body` ≤1000, `targetType`/`targetId`
for the deep link, `readAt`, indexes on
`(userId, readAt, createdAt)` and `(targetType, targetId)`).
One migration adds a partial unique index used by the pickup
reminder (see below):
`20261213040000_add_pickup_reminder_dedup_index`.

## What creates a notification

Each notification is created in the **same transaction** as
the booking transition that causes it, so a failed or retried
transition can never create one, and a successful transition
can never lose one. The titles and bodies are fixed strings
with the listing title and the other participant's display
name interpolated.

| Transition       | Recipient | Type                | Title                |
| ---------------- | --------- | ------------------- | -------------------- |
| Request created  | owner     | `BOOKING_REQUESTED` | New booking request  |
| Approved         | borrower  | `BOOKING_APPROVED`  | Booking approved     |
| Rejected         | borrower  | `BOOKING_REJECTED`  | Booking rejected     |
| Return requested | owner     | `RETURN_REQUESTED`  | Return requested     |
| Return confirmed | both      | `BOOKING_COMPLETED` | Booking completed    |
| Dispute opened   | both      | `DISPUTE_UPDATED`   | A dispute was opened |

No notification is created on cancel, expiry, ready-for-pickup
or confirm-pickup: the blueprint's notification list does not
ask for them and there is no enum type for them, so none was
invented. Ready-for-pickup does not fire the reminder — the
sweep below does.

## Pickup reminder sweep

A native hourly `setInterval` scheduler (unref'd, the same
pattern as the booking-expiry scheduler) sends pickup
reminders. A booking is eligible when it is APPROVED or
READY_FOR_PICKUP, its `startAt` is in the future and within
24 hours, and the borrower has no existing `PICKUP_REMINDER`
for that booking. The reminder goes to the borrower only:
"Pickup reminder" — "Your pickup of {title} starts on
{en-GB date}."

Deduplication is enforced three ways, so a retry or a
concurrent sweep can never double-send:

1. the sweep checks first for an existing reminder;
2. the partial unique index
   `notifications_one_pickup_reminder_per_booking`
   (`user_id, type, target_type, target_id` where
   `type = 'PICKUP_REMINDER'`) rejects a duplicate at the
   database level;
3. a `P2002` unique-violation is caught and skipped.

`@nestjs/schedule` is not used: it is ESM-only and breaks the
CommonJS Jest setup (removed in Phase 5 for the same reason).

## Endpoints

All under `/api/v1`, session + CSRF required (guests get 401).
A notification belongs to exactly one user; anyone else's
notification is 404, never 403, so nothing leaks.

| Method | Route                     | Notes                                                                                                                         |
| ------ | ------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/notifications`          | own only; `page` (≥1), `limit` (1–50, default 20), `unreadOnly`; returns `{ notifications, unreadCount, total, page, limit }` |
| `POST` | `/notifications/:id/read` | own only, idempotent; sets `readAt`                                                                                           |
| `POST` | `/notifications/read-all` | marks all of the caller's unread notifications read; `{ marked }`                                                             |

## Read state

Opening the notifications page never marks anything read —
that is the blueprint's explicit rule ("Do not mark every
notification read just because a page was opened"). Marking
is an explicit action: one notification's button, or the
"Mark all as read" button. `GET` never changes `readAt`.

## Frontend

- The header bell polls `GET /notifications?unreadOnly=true&limit=1`
  every 30 seconds while logged in and the tab is visible,
  and shows the unread count as a badge (capped at `9+`). A
  failed poll keeps the last count — the bell never breaks
  the header. It links to `/notifications`.
- `/notifications` — the list with an All/Unread filter,
  pagination, one "Mark as read" button per unread item, a
  "Mark all as read" button, and a "View booking" deep link
  for booking notifications (the booking page re-checks that
  the viewer is a participant).
