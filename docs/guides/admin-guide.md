# BorrowBox — admin guide

Phase 10 (release candidate). For moderators and admins:
moderation, disputes, suspensions and audit review. Every
high-impact action writes exactly one `AuditLog` row in the
same transaction — the audit log is the record of what staff
did, and it survives actor deletion (actorId becomes null).

## Roles

| Role      | Can do                                                                                              |
| --------- | --------------------------------------------------------------------------------------------------- |
| USER      | Everything in the user guide.                                                                       |
| MODERATOR | Dashboard, reports, disputes, listings (hide/restore/remove), reviews (approve/reject), warn users. |
| ADMIN     | Everything a moderator can, plus users (status/role), categories, audit log.                        |

Admins cannot change their own status or role, or another
admin's — a second admin is needed outside the endpoint scope.
Users cannot promote themselves.

## Admin area (`/admin`)

Sections: **Dashboard** (live counts: users, listings,
bookings, reports, disputes, reviews by status), **Reports**,
**Disputes**, **Users** (admin only), **Listings**,
**Reviews**, **Categories** (admin only), **Audit log**
(admin only).

## Reports queue

- A report names a target (USER, LISTING, MESSAGE, BOOKING or
  REVIEW), a reason (scam suspicion, unsafe item, inaccurate
  listing, harassment, prohibited item, suspicious behaviour,
  other) and a description. The reporter may attach up to 8
  private evidence photos — only the reporter and staff can
  fetch them.
- Triage: read the report, open the target, check the
  reporter's other reports and the target's history. Then
  resolve it (with a note) or escalate: hide the listing,
  warn/limit/suspend the user, or open a dispute.
- A reporter cannot report themselves and cannot open a second
  report on the same target while one is open.

## Disputes

- A dispute is opened from a booking (APPROVED,
  READY_FOR_PICKUP, ACTIVE or RETURN_REQUESTED). There is at
  most one open dispute per booking.
- Resolution outcomes (each is terminal, moves the booking to
  its documented state, writes a `DISPUTE_RESOLVED` event,
  notifies both participants and writes one audit row):
  - `RESOLVED_RETURNED` → booking COMPLETED.
  - `RESOLVED_COMPENSATION_OFF_PLATFORM` → COMPLETED (the app
    processes or promises nothing — the agreement is between
    the two people).
  - `NO_VIOLATION` → the staff member chooses the booking
    outcome explicitly: COMPLETED or CANCELLED. The finding
    alone never restores the booking to a live state.
  - `ACCOUNT_ACTION` → CANCELLED.
  - `UNRESOLVED` → CANCELLED.
    A finding with an outcome it does not allow is refused
    (400 `VALIDATION_ERROR`). The staff resolution note stays
    staff-only; participants see only the generic outcome
    summary.
- A resolved dispute cannot be re-resolved (409
  `DISPUTE_ALREADY_RESOLVED`).

## Users

- **Warn** — sends an `ACCOUNT_WARNING` notification plus an
  audit row; no status change.
- **Limit** — the user can log in and browse but cannot write
  (no listings, bookings or messages). Use for a first or
  minor offence.
- **Suspend** — the user cannot log in and all live sessions
  are revoked. Their PUBLISHED listings stay visible until a
  moderator hides each one individually.
- **Restore** — returns a LIMITED or SUSPENDED user to ACTIVE.
- **Change role** — USER / MODERATOR / ADMIN. Every change
  needs a reason (recorded in the audit log).

## Listings

- **Hide** — removes a listing from public view (status HIDDEN);
  the owner can see it but cannot publish it again until staff
  restores it.
- **Restore** — returns a hidden listing to PUBLISHED.
- **Remove** — permanently removes it from public view
  (status REMOVED); bookings stay in history.
- Moderators can do all three; the Listings tab is staff-wide.

## Reviews

- Reviews start PENDING; only APPROVED reviews are public.
  Approve or reject from the Reviews section. An average
  rating appears only at 3 or more approved reviews.
- One review per reviewer per booking; the reviewee is always
  the other participant, so self-review is impossible.

## Categories

- Create and rename categories (admin only). Renaming a
  category does not change its listings. Categories with
  listings cannot be deleted (the seed repairs names on
  re-seed; do not edit seed data to add staff users).

## Audit log

- Filter by action text and target type (USER, LISTING,
  BOOKING, MESSAGE, REVIEW, REPORT, DISPUTE, CATEGORY).
  Each row records who did what, to which target, when, and
  with what reason. The log is append-only and is never
  deleted by the app.

## Escalation order (suggested)

1. Warn for a first minor issue.
2. Limit for a repeat or a serious listing/report problem.
3. Suspend for scams, harassment, prohibited items or repeated
   offences after a limit.
4. Remove the offending listing at the same time as a limit or
   suspension, and hide any other PUBLISHED listings from that
   user individually.
5. Record the reason on every action — the audit log is what
   the next moderator (and the user, if they appeal) will read.

## Phase 11–12 admin tools

- **Settings**: site name, support email/info, announcement and
  prohibited-items policy. Every change needs a reason, is
  version-checked, kept in history and can be restored.
- **Support**: member ticket queue with staff-only notes.
- **Deletion requests**: preview (dry run), hold/release,
  cancel (restores the account) and complete erasure. Live
  bookings, open disputes and the last admin block completion.
- **Audit chain**: "Verify audit chain" recomputes the
  tamper-evident hash chain; legacy pre-chain rows are reported
  separately.
- **MFA**: administrators with confirmed MFA must verify each
  session before admin tools open. Promotion to ADMIN requires
  the target to have MFA confirmed (first-admin bootstrap
  excepted).

## Lost authenticator device (local owner recovery)

Admin tools require confirmed MFA and a verified session;
there is no email bypass. If the owner loses the device and
recovery codes, recovery is a local, physical-access
procedure: stop the API, connect to PostgreSQL as the
database owner, delete the admin's row from
`mfa_credentials`, restart, sign in with the password and
enroll a new authenticator immediately. Record the incident.
Anyone with database-owner access already controls the data,
so protect that account and the MFA_ENCRYPTION_KEY backup.
