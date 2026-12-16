# Support and contact workflow

BorrowBox has no separate support inbox in v1. Every route to a
human goes through the in-app report and dispute workflows,
which create an audited record a moderator works from. This
document is the process moderators and admins follow; the
member-facing summary lives on the Help & safety page
(`/safety`).

## How a member reaches support

| Situation                                    | Route                                                        |
| -------------------------------------------- | ------------------------------------------------------------ |
| A listing is wrong, unsafe or prohibited     | Report the listing (listing page → Report)                   |
| A member is abusive, fraudulent or harassing | Report the member (their profile → Report); block them too   |
| A booking went wrong (damage, no-show)       | Open a dispute on the booking (up to 7 days after return)    |
| A message is abusive                         | Report the member; block them to stop further messages       |
| Account access problems                      | Forgot-password flow; a suspended member cannot log in       |
| Anything else                                | Report the closest listing/member and explain in the details |

Reports need at least 10 characters of description and can
carry up to 8 evidence photos. One open report per member per
target is enforced; closing a report lets the member report
again if the problem returns.

## How staff work the queues

1. **Reports** (`/admin` → Reports): read the case (target
   summary + evidence; viewing is audited), set `IN_REVIEW`
   while investigating, then close as `ACTION_TAKEN` or
   `DISMISSED` with a note. The reporter is notified of every
   status change; the internal note is never shared.
2. **Disputes** (`/admin` → Disputes): read both sides and the
   evidence, resolve with one of the five resolutions and an
   explicit booking outcome. Both participants are notified.
3. **Accounts**: warn first for minor issues; moderators may
   limit or suspend ordinary accounts, admins also manage
   roles. Every action needs a reason and writes an audit row.
4. **Listings/reviews**: hide or remove listings, approve or
   reject pending reviews, each with a reason where required.

Median time to first moderation action is on the admin
dashboard (Platform health), computed from report creation to
the first `REPORT_STATUS` audit row.

## What support cannot do in v1

- No email/phone support channel and no notification emails
  (in-app notifications only, plus auth mail).
- No payments, deposits held, refunds or insurance: money is
  settled directly between members, off-platform.
- No account-deletion erasure self-service: deletion is a
  request that an admin completes under the retention rules
  (`docs/database/schema.md`).
- No identity verification: trust comes from reviews, reports
  and moderation, not documents.

## General support tickets (Phase 12)

Members open private support tickets from `/support` (general,
account, booking, safety, technical) — separate from misconduct
reports and booking disputes. Staff work the queue in Admin →
Support; staff-only notes are never shown to the member. A
member may hold at most 5 open tickets. Staff replies notify
the member in-app (and by email when opted in).
