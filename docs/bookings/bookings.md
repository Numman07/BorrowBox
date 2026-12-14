# Booking engine (Phase 5)

Blueprint §5.4, §11.4, §14. The booking engine turns a published
listing and a date range into a PENDING request, then into an
APPROVED booking (or a rejection, cancellation or expiry), with
exactly one `BookingEvent` per transition, all inside database
transactions.

No schema change was needed in Phase 5: `Booking`,
`BookingEvent` and the GiST exclusion constraint come from
Phase 2, and the availability blocks they are checked against
come from Phase 4.

## Endpoints

All under `/api/v1`, session + CSRF required (guests get 401).

| Method | Route                                                | Notes                                                                                    |
| ------ | ---------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `POST` | `/listings/:id/bookings`                             | request a booking (blueprint §11.4)                                                      |
| `GET`  | `/bookings?role=borrowed\|lent&status=&page=&limit=` | my bookings; limit 1–50, default 20                                                      |
| `GET`  | `/bookings/:id`                                      | participants only; others get 404                                                        |
| `POST` | `/bookings/:id/approve`                              | owner only, PENDING only                                                                 |
| `POST` | `/bookings/:id/reject`                               | owner only, PENDING only; optional `reason`                                              |
| `POST` | `/bookings/:id/cancel`                               | borrower (PENDING) or either participant (APPROVED, READY_FOR_PICKUP); optional `reason` |
| `POST` | `/bookings/:id/ready-for-pickup`                     | owner only, APPROVED only; optional `conditionNotes` (Phase 6)                           |
| `POST` | `/bookings/:id/confirm-pickup`                       | borrower only, READY_FOR_PICKUP only; optional `note` (Phase 6)                          |
| `POST` | `/bookings/:id/request-return`                       | borrower only, ACTIVE only; optional `conditionNotes` (Phase 6)                          |
| `POST` | `/bookings/:id/confirm-return`                       | owner only, RETURN_REQUESTED only; optional `note` (Phase 6)                             |
| `POST` | `/bookings/:id/disputes`                             | either participant, live states only; `reason` required (Phase 6)                        |
| `POST` | `/bookings/:id/evidence`                             | multipart image, participant only, live states only (Phase 6)                            |
| `GET`  | `/bookings/:id/evidence/:attachmentId`               | participant only, `private, no-store` (Phase 6)                                          |

The handover, return, dispute and evidence flows are
documented in [`handover.md`](./handover.md).

## State machine

`apps/api/src/bookings/booking-policy.ts` is the single source
of truth: `BOOKING_TRANSITIONS` lists the permitted actions per
status, `allowedActor` names who may perform each action, `canTransition` answers the general question. A client
never sends a target status — every transition is an explicit
service method (blueprint §14).

| Current                      | Permitted next                                                              |
| ---------------------------- | --------------------------------------------------------------------------- |
| PENDING                      | APPROVED (owner), REJECTED (owner), CANCELLED (borrower), EXPIRED (system)  |
| APPROVED                     | READY_FOR_PICKUP (owner), CANCELLED (either), DISPUTED (either)             |
| READY_FOR_PICKUP             | ACTIVE via confirm-pickup (borrower), CANCELLED (either), DISPUTED (either) |
| ACTIVE                       | RETURN_REQUESTED (borrower), DISPUTED (either)                              |
| RETURN_REQUESTED             | COMPLETED via confirm-return (owner), DISPUTED (either)                     |
| DISPUTED                     | COMPLETED or CANCELLED via staff resolution                                 |
| COMPLETED                    | DISPUTED (either participant, within 7 days of the original return)         |
| REJECTED, CANCELLED, EXPIRED | terminal                                                                    |

A dispute opened while the item is still held
(`returnedAt` is null) blocks the listing's dates through the
exclusion constraint. A dispute opened after the return is a
post-return case: `returnedAt` is set, the case stays visible
to participants and staff with evidence access, but it never
reacquires the old reservation, blocks dates, or locks listing
terms. The 7-day window runs from the earliest of
`returnedAt`/`completedAt` (the original return; legacy rows
without `returnedAt` fall back to `completedAt`), is inclusive
at exactly 7 days, and staff resolution never restarts it.

## Request rules

Checked in `BookingsService.requestBooking`, in this order:

1. The listing must exist and be visible to the requester:
   non-owners only see PUBLISHED listings, so a draft, paused or
   archived listing returns 404 to them (never a leak).
2. Self-booking is refused with 403 `SELF_BOOKING`.
3. Both participants must be ACTIVE (409 `ACCOUNT_NOT_ACTIVE`
   otherwise). Sessions already reject non-ACTIVE users; this is
   defense in depth for a status that changed mid-session.
4. Dates: `startAt` in the future, `endAt` after `startAt`,
   duration at most `BOOKING_MAX_DAYS` (env, default 30) —
   invalid ranges return 400 `VALIDATION_ERROR` with field
   details. Half-open `[startAt, endAt)` in UTC; the frontend
   sends noon UTC for the picked dates.
5. Overlap with a confirmed booking that still holds the item
   (APPROVED, READY_FOR_PICKUP, ACTIVE, RETURN_REQUESTED, or
   DISPUTED with `returnedAt` null) returns 409
   `BOOKING_CONFLICT`. Overlapping PENDING requests are allowed
   by design; adjacent intervals are allowed by the half-open
   rule. Overlap with an availability block returns 409
   `AVAILABILITY_CONFLICT`.

Member blocks are rechecked at the final eligibility decision:
the request transaction takes the listing row lock first, then
a deterministic per-pair advisory lock
(`apps/api/src/common/user-pair-lock.ts`) that block/unblock
and message sending also take, and re-reads both block
directions before creating anything. A block that commits
while a request queues on the listing therefore still refuses
the request (owner-blocked: hidden-listing 404;
borrower-blocked: 409 `BLOCKED`) with no booking, event or
notification; an unblock that commits first lets it through;
a request that committed first stands. The identical-retry
dedupe runs before the block recheck, so a legitimate retry
returns the existing booking instead of creating a second one.

A successful request creates the booking and exactly one
REQUESTED event (actor = borrower, note = the optional request
message) in the same transaction.

## Approval, rejection, cancellation

- **Approve** (owner only, PENDING only): takes a row lock on
  the listing (`SELECT ... FOR UPDATE`, with the `::uuid` cast
  the Phase 4 image-count fix established) and on the booking,
  then rechecks inside the transaction — still PENDING, both
  participants ACTIVE, start still in the future, dates still
  free of confirmed bookings and blocks. Then it sets APPROVED
  - `approvedAt` and writes exactly one APPROVED event in the
    same transaction. The Phase 2 GiST exclusion constraint is
    the backstop: a 23P01 rejection (or a 40P01 deadlock abort
    when two approvals race, the same outcome the Phase 2
    concurrency test accepts) becomes 409 `BOOKING_CONFLICT`
    with a useful message, and the loser stays PENDING.
- **Reject** (owner only, PENDING only): sets REJECTED and one
  REJECTED event; the optional reason is the event note.
- **Cancel**: PENDING by the borrower only — the owner gets 403
  and is told to reject instead. APPROVED by either
  participant. Sets `cancelledAt` and one CANCELLED event.
- **Retries**: a second approve/reject/cancel on a booking that
  has already moved returns 409 `BOOKING_STATUS_INVALID` and
  writes no duplicate event. The actor check runs before the
  state check, so the wrong participant gets 403 whatever the
  state; a stranger gets 404 so a booking's existence does not
  leak.
- **Failed approval leaves no trace**: when the recheck fails
  (dates taken, block added after the request), the transaction
  rolls back — the booking stays PENDING with no APPROVED
  event. Covered by e2e tests.

## Expiry

A PENDING booking whose `startAt` has passed is EXPIRED with
one system event (actor null). There is no separate "respond
within X hours" deadline in the blueprint, so `startAt` is the
deadline.

- **Hourly sweep**: `BookingExpiryScheduler` runs
  `expireStalePendingBookings()` once an hour.
- **Lazy expiry**: detail and list reads reconcile the
  bookings they return, and approve/reject/cancel expire a
  stale booking first and answer 409 `BOOKING_EXPIRED`.
- The sweep is idempotent: expired bookings are not PENDING,
  so a second run finds nothing (asserted in e2e).

The scheduler uses a native `setInterval` (unref'd, cleared
on shutdown), not `@nestjs/schedule`: version 12 of that
package is ESM-only (`"type": "module"`) and cannot be loaded
by this project's CommonJS Jest setup. The expiry itself is a
service method, so it is tested directly without the timer.

One sub-second race remains: if `startAt` passes between the
pre-check and the approval transaction, the approval answers
409 `BOOKING_EXPIRED` but the row is only expired on the next
read or sweep. The response is correct either way.

## Serializers and privacy

`booking-serializers.ts`: a booking returns its listing (id,
slug, title, includedAccessories, images), owner and borrower summaries (id,
displayName, approximateArea, avatarUrl) and — on detail — the
event timeline with actor names (null for system events), the
handover checklist, the return record, open disputes and
private evidence. `replacementValue`, owner/borrower emails and any exact
address are never returned. Listing image URLs reuse the
controlled Phase 4 image route.

## Frontend pages

- `/listings/:slug` — a logged-in non-owner now gets the real
  request form (start/end dates, optional message, pickup-rule
  checkbox) instead of the Phase 4 disabled button; submitting
  navigates to the new booking. Guests still get the login
  link; owners still get the owner panel.
- `/bookings` — Borrowed / Lent / Incoming-requests tabs
  (incoming = lent + PENDING), status badges, local dates.
- `/bookings/:id` — listing, participants, dates, event
  timeline, and only the actions the current user may take in
  this state (Approve / Reject with optional reason, Cancel
  with optional reason, the Phase 6 handover and return steps
  with their note fields, and Open a dispute). The page also
  shows the handover checklist, the return record, disputes
  and private evidence. Other states show what is happening
  instead of a dead button.

## Tests

- `booking-policy.spec.ts` (11): transitions, actors, terminal
  states, Phase 6 handover actors and dispute actors.
- `booking-dto.spec.ts` (6): the Phase 3 DTO regression — the
  `@Body()`/`@Query()` parameter types are real value imports,
  so `design:paramtypes` is the DTO class.
- `bookings.e2e-spec.ts` (29): request validation, self-booking,
  hidden listings, conflicts, adjacent intervals, overlapping
  pendings, reads and IDOR (404 for strangers, 401 for guests),
  pagination, approve/reject/cancel rules and wrong-state 409s,
  block-after-request rollback, concurrent approvals through
  the real API (exactly one APPROVED, one PENDING, one event,
  409 `BOOKING_CONFLICT` for the loser — run three times),
  expiry on read, expiry refusal on approve, sweep idempotence.
  The Phase 5 assertion that `ready-for-pickup` returns 404
  now asserts 409 `BOOKING_STATUS_INVALID` instead — the
  route exists since Phase 6, the state is wrong. Full
  handover coverage lives in `handover.e2e-spec.ts` (18 tests;
  see [`handover.md`](./handover.md)).
- Frontend Vitest (12 new in Phase 5): request form validation and
  noon-UTC payload, detail-page actions per actor, bookings
  list tabs. Phase 6 adds 6 more on the detail page (handover
  steps, dispute form, evidence upload).
- Playwright (3 new): two-user request → approve with reload,
  cancel path, mobile request without horizontal overflow.
  The spec seeds its lender/borrower with server-side sessions
  written directly to the database (the same rows login
  writes) because the register/login endpoints share a
  5-per-IP rate-limit budget the auth journey already uses up
  in a run. No protection is weakened: the browser still sends
  the real HttpOnly session cookie and CSRF cookie, and every
  mutation still passes the CSRF guard.

## Known limitations

- Booking writes have no dedicated rate limit (same as Phase 4
  listing writes). Auth endpoints are rate-limited; a booking
  write limit is a Phase 9 hardening item.
- No idempotency key on booking creation: the frontend disables
  double-submit, and a retried request creates a second PENDING
  booking (allowed by design). Approval is protected by the
  transaction + constraint instead.
- No notifications yet — the BookingEvent timeline is the audit
  trail; notifications arrive in Phase 7.
- No email is sent on request/approval — the Phase 3 local mail
  flow covers verification and password reset only.
