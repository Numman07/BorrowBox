# Reviews (Phase 8)

Blueprint §5.7, §11.5. After a booking completes, each participant
may review the other one once. A review is about the person, not
the item: the reviewee is always the other participant, so a
self-review is impossible by construction.

Reviews start `PENDING` and stay invisible until a moderator or
admin approves them. A rejected review is hidden but retained in
the database (never hard-deleted), so a moderation decision can
always be audited later.

## Endpoints

All under `/api/v1`. Guests get 401 on the submit route; the
public list needs no session.

| Method | Route                   | Notes                                                              |
| ------ | ----------------------- | ------------------------------------------------------------------ |
| `POST` | `/bookings/:id/reviews` | participant only, session + CSRF; booking must be `COMPLETED`; 201 |
| `GET`  | `/users/:id/reviews`    | public; approved reviews only, newest first                        |

## Rules

- **Who can review:** only a participant of a `COMPLETED`
  booking, exactly once. A second review from the same reviewer
  for the same booking is 409 `REVIEW_ALREADY_EXISTS`.
- **Wrong booking state:** any booking that is not `COMPLETED`
  is 409 `BOOKING_STATUS_INVALID`.
- **Not a participant:** 404, the same code as a missing
  booking, so a booking's existence never leaks.
- **Rating:** an integer from 1 to 5. A comment is optional,
  trimmed, at most 2000 characters.
- **Suspended or limited accounts** cannot submit (409
  `ACCOUNT_NOT_ACTIVE`); a `LIMITED` user may still read the
  public list, like any guest.

## Public aggregates

`GET /users/:id/reviews` returns `{ userId, reviews,
reviewCount, averageRating }`. `reviewCount` counts approved
reviews only, and `averageRating` is rounded to one decimal
place and appears only once there are **at least 3 approved
reviews** — a single 5-star review must not look like a
reputation. Below that threshold the profile shows the count
and explains that an average appears once there are at least 3. The aggregate rule lives in one place,
`AGGREGATE_MINIMUM_REVIEWS = 3` in `ReviewsService`.

## Moderation

Moderation is an admin-area action (see `admin.md`): only
`PENDING` reviews can be approved or rejected, and rejecting
requires a reason. Approving makes the review public and
recomputes the aggregate on the next read — aggregates are
computed live from approved rows, never stored, so they can
never go stale.

## UI

- A completed booking's detail page shows the review form to
  either participant (rating 5–1, optional comment, submit
  button). After submitting, the page explains the review will
  appear once a moderator approves it; a duplicate submit
  shows "You have already reviewed this booking."
- A public profile shows the review card below the profile:
  the average and count when available, then each approved
  review with rating, reviewer name, date and comment as
  React text.
