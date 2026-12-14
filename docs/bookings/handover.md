# Handover, return and disputes (Phase 6)

Blueprint §5.5, §5.8, §6, §11.4, §14. Phase 6 finishes the
booking lifecycle: approval creates a handover checklist, the
owner marks the item ready, the borrower confirms collection
(only then does the booking become ACTIVE), the borrower
requests a return, and the owner inspects and confirms it —
completing the booking. Either participant can open a dispute
on a live booking, which blocks it until a moderator resolves
it (Phase 8). Private evidence photos support both the
handover and the dispute.

No schema change was needed in Phase 6: `Handover`,
`ReturnRecord`, `Dispute` and `Attachment` all come from
Phase 2. No new dependency: evidence reuses the Phase 4
storage module (magic-byte validation, sharp re-encode, EXIF
stripped).

## Endpoints

All under `/api/v1`, session + CSRF required (guests get 401).
Strangers get 404 on every booking route, so a booking's
existence never leaks.

| Method | Route                                  | Notes                                                                                            |
| ------ | -------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `POST` | `/bookings/:id/ready-for-pickup`       | owner only, APPROVED only; optional `conditionNotes` (≤1000)                                     |
| `POST` | `/bookings/:id/confirm-pickup`         | borrower only, READY_FOR_PICKUP only; optional `note` (≤1000)                                    |
| `POST` | `/bookings/:id/request-return`         | borrower only, ACTIVE only; optional `conditionNotes` (≤1000)                                    |
| `POST` | `/bookings/:id/confirm-return`         | owner only, RETURN_REQUESTED only; optional `note` (≤1000)                                       |
| `POST` | `/bookings/:id/cancel`                 | now also either participant from READY_FOR_PICKUP (Phase 5: PENDING borrower, APPROVED either)   |
| `POST` | `/bookings/:id/disputes`               | either participant, live states only; `reason` required 1–500, `description` optional ≤2000; 201 |
| `POST` | `/bookings/:id/evidence`               | multipart image, participant only, live states only; 201                                         |
| `GET`  | `/bookings/:id/evidence/:attachmentId` | participant only; `private, no-store`                                                            |

## Handover checklist

Approval creates the `Handover` row in the same transaction
as the APPROVED event (upsert — a retried approval can never
duplicate it). `ready-for-pickup` records the owner's
confirmation timestamp and optional condition notes on it;
`confirm-pickup` records the borrower's confirmation
timestamp. The listing's `includedAccessories` is shown
read-only in the UI checklist — it is part of the listing, not
a second copy. The `conditionNotes` are also the note on the
READY_FOR_PICKUP / RETURN_REQUESTED event, so the other
participant sees them in the timeline; the confirming party's
free note goes on the COLLECTED / COMPLETED event.

## Return and completion

`request-return` creates the `ReturnRecord` with the
borrower's request timestamp and condition notes.
`confirm-return` sets the owner's confirmation timestamp,
`completedAt` and the immutable `returnedAt` marker to the
same instant, and writes exactly **one** COMPLETED event
(RETURN_REQUESTED → COMPLETED). The seed's 38-event layout
has one completion event per completed booking;
`RETURN_CONFIRMED` exists only for the legacy 40-event demo
data the seed repair converts (see `seed.ts`), so the service
never writes it.

## Disputes

Opening a dispute creates the `Dispute` row (status OPEN),
moves the booking to DISPUTED, and writes one DISPUTED event
— all in one transaction, with the booking row locked
(`SELECT ... FOR UPDATE`) so two simultaneous opens yield
exactly one dispute and one event. A second sequential open
fails on state (409 `BOOKING_STATUS_INVALID`), because the
booking is already DISPUTED. While DISPUTED, every other
lifecycle action returns 409; staff resolution moves the
booking to COMPLETED or CANCELLED.

A dispute may also be opened from COMPLETED within exactly
7 days of the original return. That post-return case keeps
`returnedAt` set, so it does not block dates, availability,
search, the calendar or listing terms, and a later booking for
the released dates stands. Staff resolution preserves the
original `returnedAt`/`completedAt`; only the dispute row
records the moderation time, so repeat complaints share the
original deadline.

Opening a dispute is a safety action, so the service does not
add its own account-status check: the session guard already
rejects non-ACTIVE accounts (401, existing session dead —
Phase 3 behaviour, covered by a test), and the lifecycle
actions keep their `ACCOUNT_NOT_ACTIVE` 409 as defense in
depth, mirroring approve.

## Private evidence

Evidence is a photo attached to the booking itself
(`Attachment` with `targetType: BOOKING`, `targetId` = the
booking id — the actual authorized target). It is accepted
only while the booking is live (APPROVED, READY_FOR_PICKUP,
ACTIVE, RETURN_REQUESTED, DISPUTED): a PENDING request has
nothing to photograph yet, and terminal bookings keep their
history read-only.

Validation mirrors listing images (blueprint §12.4): JPEG,
PNG and WebP only, detected from magic bytes (never the
filename or browser MIME), ≤5 MB (multer limit → 413
`FILE_TOO_LARGE`), decoded and re-encoded by sharp (EXIF
stripped, max 1600 px), random UUID name under
`UPLOAD_DIR/evidence/`, at most 8 photos per booking (the
same bound as listing images; the count is rechecked inside
the transaction under a booking-row lock, and a failed upload
removes its orphan file). Evidence is never served by the
public listing-image route — the route looks up listing
images by id, so an evidence id is 404 there (tested) — and
the download route checks participation first, then that the
attachment really belongs to this booking and target type, so
a crafted id can never leak another booking's file.

## State machine

`booking-policy.ts` is the single source of truth; Phase 6
extends `allowedActor` to every action. The actor check runs
before the state check, so the wrong participant gets 403
even when the booking is already in a state that forbids the
action (Phase 5 precedent).

| Current                      | Permitted next (Phase 6)                                                    |
| ---------------------------- | --------------------------------------------------------------------------- |
| APPROVED                     | READY_FOR_PICKUP (owner), CANCELLED (either), DISPUTED (either)             |
| READY_FOR_PICKUP             | ACTIVE via confirm-pickup (borrower), CANCELLED (either), DISPUTED (either) |
| ACTIVE                       | RETURN_REQUESTED (borrower), DISPUTED (either)                              |
| RETURN_REQUESTED             | COMPLETED via confirm-return (owner), DISPUTED (either)                     |
| DISPUTED                     | COMPLETED or CANCELLED via staff resolution                                 |
| COMPLETED                    | DISPUTED (either participant, within 7 days of the original return)         |
| REJECTED, CANCELLED, EXPIRED | terminal                                                                    |

## Serializers and privacy

Booking detail now also returns `handover` (null until
approval), `returnRecord` (null until a return is
requested), `disputes[]` (reason, description, status,
resolution, opener, resolver, timestamps) and `evidence[]`
(id, mimeType, sizeBytes, createdAt, download URL). The list
summary gains only `listing.includedAccessories` (for the
checklist) and stays without evidence. No emails, no exact
addresses, no replacement values.

## Frontend pages

`/bookings/:id` gains the contextual Phase 6 actions —
Mark ready for pickup, Confirm pickup, Request return,
Confirm return (each with its optional note field), Cancel
from READY_FOR_PICKUP, and an Open a dispute form (reason
required) — plus a Handover checklist section (confirmations,
condition notes, included accessories), a Return section, a
Disputes section, and an Evidence photos section (private
note, upload form, download links). A DISPUTED booking shows
the blocked message instead of actions.

## Tests

- `booking-policy.spec.ts` (+3): READY_FOR_PICKUP cancel to
  either participant, handover steps to the right participant,
  dispute to either participant from live states only.
- `booking-dto.spec.ts` (+2): `HandoverNotesDto` as the
  `@Body()` type of all four handover steps, `OpenDisputeDto`
  as the `@Body()` type of `openDispute` (the Phase 3 DTO
  regression).
- `handover.e2e-spec.ts` (18): the full lifecycle with actors,
  timestamps, notes and exactly one COMPLETED event (and zero
  RETURN_CONFIRMED events); cancel from READY_FOR_PICKUP by
  either participant; impersonation 403 / stranger 404 per
  step; wrong-order 409s with no new event; repeated
  confirmations 409 with exactly one event each; suspended
  owner 401 with the session dead, then 200 once restored;
  dispute from ACTIVE / APPROVED / RETURN_REQUESTED, second
  dispute 409, simultaneous opens yielding exactly one
  dispute, dispute blocking return/cancel/confirm-return,
  PENDING and COMPLETED disputes 409, reason validation;
  evidence upload/download participant-only, wrong-booking
  and made-up ids 404, guest 401, SVG/text/empty 400,
  oversized 413, no row left behind, PENDING/COMPLETED 409,
  8-photo cap, and no serving through the public image route.
- `bookings.e2e-spec.ts`: the Phase 5 test asserting 404 for
  the not-yet-built action now asserts 409
  `BOOKING_STATUS_INVALID` — the route exists, the state is
  wrong.
- Frontend Vitest (+6 on the detail page): ready-for-pickup
  with notes, confirm-pickup with the checklist, request
  return, cancel from READY_FOR_PICKUP, dispute form, evidence
  upload.
- Playwright (+3): two-user full lifecycle with reload,
  dispute journey with evidence upload, mobile lifecycle
  without horizontal overflow. The spec seeds its
  lender/borrower with server-side sessions written directly
  to the database (the same rows login writes), as in Phase 5.

## Known limitations

- Dispute resolution (moderation, outcomes, reopening) is
  Phase 8; a DISPUTED booking has no way out yet except
  through that phase.
- Evidence has no delete endpoint: a wrongly uploaded photo
  stays attached. Deletion (owner/moderator) is a Phase 8
  item.
- Booking writes still have no dedicated rate limit (same as
  Phase 4 listing writes). Auth endpoints are rate-limited; a
  booking write limit is a Phase 9 hardening item.
- No notifications yet — the BookingEvent timeline is the
  audit trail; notifications arrive in Phase 7.
