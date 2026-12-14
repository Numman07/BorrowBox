# Booking-scoped messages (Phase 7)

Blueprint §5.6, §11.4. Every booking has at most one
conversation between its owner and its borrower. There is no
unrestricted public messaging: a conversation exists only
between the two participants of a booking, and only they (plus
moderators and admins, read-only) can read it. Messages are
stored as plain text and rendered as React text — never as
HTML — so a message body can never become markup.

No new tables were needed in Phase 7: `Conversation` and
`Message` come from Phase 2 (`Message.body` is VarChar(2000),
with `readAt` and indexes). The conversation is created on
the first send (upsert by `bookingId`, in the same
transaction as the message), so a booking that has never been
messaged simply has no conversation row yet.

## Endpoints

All under `/api/v1`, session + CSRF required (guests get 401).
Strangers get 404 on every route, so a conversation's
existence never leaks.

| Method | Route                         | Notes                                                                                            |
| ------ | ----------------------------- | ------------------------------------------------------------------------------------------------ |
| `GET`  | `/bookings/:id/messages`      | participants + moderators/admins (read-only); `{ conversationId: null, messages: [] }` when none |
| `POST` | `/bookings/:id/messages`      | participants only; `body` required, trimmed, 1–2000 chars; 201                                   |
| `POST` | `/bookings/:id/messages/read` | participants only; marks the other participant's unread messages read; `{ marked }`              |

## Access rules

- **Participants** send and read. The owner and the borrower
  of the booking, and nobody else, may write.
- **Moderators and admins** may read any conversation (service-
  level gate) but may not send. Their UI lands in Phase 8.
- **Everyone else** gets 404 — the same code as a missing
  booking, so no information leaks about whether a booking or
  a conversation exists.
- **Suspended users** get 401: the session guard rejects a
  non-ACTIVE session user and the session is effectively dead.
  The service also checks `requireActiveUser` (409
  `ACCOUNT_NOT_ACTIVE`) as defence in depth.

## Pagination (dual cursors)

The thread is paged, never read whole. `GET
/bookings/:id/messages` returns the latest page by default
(`limit` 50, max 100), oldest first, as `{ conversationId,
messages, hasMore, oldestId, newestId }`:

- **Older pages:** pass `before=<oldestId>` from the previous
  response. `hasMore` says whether another older page exists.
- **New messages (polling):** pass `after=<newestId>`. The
  response contains only messages newer than the cursor, and
  `hasMore` is always `false` in this direction — the client
  appends.
- **Both cursors:** if `before` and `after` are sent together,
  `after` wins and the request behaves exactly like an `after`
  poll. This precedence is deliberate (a poll racing a
  load-older click must not rewind the thread) and is covered
  by an API test.
- **Cursor validity:** a cursor is resolved to its message row
  first. An unknown cursor, or one from another conversation,
  is 404 — the same response as a missing booking, so cursor
  probing leaks nothing. Ordering is stable on
  `(createdAt, id)`, so a page never repeats or skips a
  message written between two reads.

## Read state

Reading never marks anything read. `GET /bookings/:id/messages`
returns `readAt` for every message but changes nothing. The
frontend marks read explicitly while the conversation view is
open, by calling `POST /bookings/:id/messages/read` when it
sees unread messages from the other participant; the response
reports how many were marked. A participant marking read only
ever marks the _other_ participant's messages — their own
messages are never marked by their own mark-read.

## Rate limiting

Message sending is limited **per user in the service**
(20 sends per 5 minutes, 429 `RATE_LIMITED`), using the
shared injectable `RateLimitStore` exported from AuthModule.
The global `RateLimitGuard` keys per IP (+ optional body
field) and is wrong for authenticated messaging: users behind
a shared IP would block each other, and an e2e budget spent
by one test would break later tests. The guard is untouched.

Trade-offs, recorded honestly:

- The limit is per process, in memory. Two API instances
  would each allow 20 sends per 5 minutes; a multi-instance
  deployment needs a shared store (Redis) — out of v1 scope.
- The service-level 429 carries no `Retry-After` header: the
  service cannot set response headers. The frontend shows the
  error message and the user retries.

## Frontend

- `/bookings/:id/messages` — the thread, with sender names and
  times, a send box (2000-character count, error display
  including the 429), a 30-second poll that skips a hidden
  tab, explicit mark-read while open, and a back link to the
  booking. The booking detail page links to it.
- Message bodies are rendered as React text (`{message.body}`),
  never with `dangerouslySetInnerHTML`. A Vitest test asserts
  that a body containing `<script>` and `<b>` creates no
  script or bold element.
