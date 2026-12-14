# Admin area (Phase 8)

Blueprint §5.7, §11.5, §14. The admin area is the moderation
console: a live dashboard, the report queue, user management,
listing moderation, dispute resolution, review moderation,
category management and the audit log. All routes live under
`/api/v1/admin` and the UI at `/admin`.

## Roles and scope

There are two staff roles, and the split is enforced in the
API, not just in the UI:

- **Moderator** — dashboard, reports, listings, disputes,
  reviews, warning a user, and restricting or suspending an
  ordinary user account (blueprint §3, "within assigned
  scope"). A moderator cannot change any staff account's
  status, cannot change roles, cannot manage categories, and
  cannot read the audit log.
- **Admin** — everything a moderator can do, plus role
  changes, categories, and the audit log.

Ordinary users get 403 on every admin route; guests get 401.
The API decides the scope; the UI only hides the tabs a role
cannot use.

## Account states

`AccountStatus` has four values. `LIMITED` and `SUSPENDED`
behave differently on purpose:

- **LIMITED** — the user can log in, browse, read and manage
  their own account, but cannot write anything: every write
  path checks for `ACTIVE` and answers 409
  `ACCOUNT_NOT_ACTIVE`. Use it for a first warning or a
  temporary restriction.
- **SUSPENDED** — the user cannot log in at all (401), and
  suspending revokes every live session immediately, so a
  suspended user is logged out everywhere at once.
- **DELETION_PENDING** — set only by the account-deletion
  flow, never by this endpoint; it also cannot log in.

A suspended user's published listings stay visible until a
moderator hides them one by one — there is no cascade, by
design (blueprint §14 does not ask for one).

## Actions and their audit trail

Every staff action writes exactly one `AuditLog` row in the
same transaction as the change, with the actor, the action,
the target and the reason. There is no staff action without
a record of who did it and why.

| Action                                                                           | Who              | Notes                                                                                                                                   |
| -------------------------------------------------------------------------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /admin/dashboard`                                                           | moderator, admin | live counts: users/listings/bookings by status, open reports/disputes, pending reviews, recent 5 reports + 5 disputes                   |
| `GET /admin/reports`, `PATCH /admin/reports/:id`                                 | moderator, admin | status + assignee; closing (`ACTION_TAKEN`/`DISMISSED`) requires a note; assignee must be staff                                         |
| `POST /admin/users/:id/warn`                                                     | moderator, admin | sends an `ACCOUNT_WARNING` notification with the reason; does not change the account status                                             |
| `GET /admin/users`, `PATCH /admin/users/:id/status`                              | moderator, admin | moderators may only change ordinary `USER` accounts; staff targets are 403 for them                                                     |
| `PATCH /admin/users/:id/role`                                                    | admin only       | `DELETION_PENDING` cannot be set here; suspending revokes sessions; a role change takes effect on the next request, without re-login    |
| `GET /admin/listings`, `PATCH /admin/listings/:id/moderation`                    | moderator, admin | `HIDE` → `UNDER_REVIEW`, `RESTORE` → `PUBLISHED` (clears `deletedAt`), `REMOVE` → `REMOVED` (sets `deletedAt`); nothing is hard-deleted |
| `GET /admin/disputes`, `PATCH /admin/disputes/:id`                               | moderator, admin | five resolutions, each with a documented booking outcome (below); note required; both participants are notified                         |
| `GET /admin/reviews`, `PATCH /admin/reviews/:id`                                 | moderator, admin | only `PENDING` reviews; rejecting requires a reason; rejected reviews are hidden but retained                                           |
| `GET /admin/categories`, `POST /admin/categories`, `PATCH /admin/categories/:id` | admin only       | slug is immutable after creation; duplicate slug is 409 `CATEGORY_SLUG_TAKEN`; no delete (listings reference categories)                |
| `GET /admin/audit-logs`                                                          | admin only       | filter by actor, target type/id, action, date range                                                                                     |

## Protections

- **No self-harm:** a staff member cannot change their own
  status or role, and cannot change another admin's status or
  role through this endpoint. A second admin is needed outside
  the endpoint (see `make-moderator.mjs` for the local
  equivalent).
- **High-impact actions require a reason:** closing a report,
  rejecting a review, resolving a dispute, warning, limiting
  or suspending a user, and moderating a listing all require
  a non-empty reason. The API refuses the request without one.
- **Idempotency:** setting a user to the status they already
  have is allowed and audited, so a retried request does not
  error and does not double-apply.

## Dispute resolutions

Resolving a dispute is the only way a `DISPUTED` booking
moves again. The booking and the dispute are updated in one
transaction (both rows locked), the `DISPUTE_RESOLVED` event
is written with the resolution note, both participants get a
`DISPUTE_UPDATED` notification naming the outcome, and one
audit row is written. A second resolve is 409
`DISPUTE_ALREADY_RESOLVED`. Resolution preserves the original
`returnedAt`/`completedAt` (completion is only initialised
when the decision completes a booking that had not finished);
the moderation time lives on the dispute row, so a decision
can never restart the 7-day post-return dispute window.

| Resolution                           | Booking becomes                           | Meaning                                                                                                                                                                   |
| ------------------------------------ | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RESOLVED_RETURNED`                  | `COMPLETED`                               | the item came back; the booking is done                                                                                                                                   |
| `RESOLVED_COMPENSATION_OFF_PLATFORM` | `COMPLETED`                               | the parties settled outside the app; the app processes and promises nothing                                                                                               |
| `NO_VIOLATION`                       | COMPLETED or CANCELLED, chosen explicitly | no violation was found; the finding alone never restores the booking to a live state — the staff member picks the terminal outcome, and a missing choice is refused (400) |
| `ACCOUNT_ACTION`                     | `CANCELLED`                               | the booking is cancelled and the account action is handled separately                                                                                                     |
| `UNRESOLVED`                         | `CANCELLED`                               | the dispute could not be resolved; the booking is cancelled                                                                                                               |

## Making a first moderator

The seed never creates staff users, and the API has no
self-promotion endpoint. On a local database, promote an
existing user with:

```sh
npm run make-moderator -- <email> [MODERATOR|ADMIN]
```

`scripts/make-moderator.mjs` carries the same guards as the
seed: it refuses production, non-local databases, and any
database other than `borrowbox` / `borrowbox_test`. Never
point it at a real database.
