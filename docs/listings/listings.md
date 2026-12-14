# Listings (Phase 4)

Blueprint §5.2, §11.3, §12.4. Owner-managed listings with real
PostgreSQL search (`docs/listings/search.md`) and local image
storage (`docs/listings/images.md`).

## Lifecycle

Statuses: `DRAFT`, `PUBLISHED`, `PAUSED`, `ARCHIVED`,
`UNDER_REVIEW`, `REMOVED`. Only the owner can change a listing, and
only while it is `DRAFT`, `PUBLISHED` or `PAUSED`.

| Action  | Allowed from                           | Effect                             |
| ------- | -------------------------------------- | ---------------------------------- |
| publish | DRAFT, PAUSED                          | PUBLISHED, sets `publishedAt`      |
| pause   | PUBLISHED                              | PAUSED                             |
| archive | DRAFT, PUBLISHED, PAUSED               | ARCHIVED                           |
| delete  | any editable status, no active booking | soft delete: REMOVED + `deletedAt` |

`UNDER_REVIEW` and `REMOVED` are moderation outcomes (Phase 8);
no Phase 4 endpoint sets them. Deleting with an active booking
(PENDING, APPROVED, READY_FOR_PICKUP, ACTIVE, RETURN_REQUESTED,
DISPUTED) is refused with 409 `LISTING_HAS_ACTIVE_BOOKING` — archive
instead, so booking history is kept. A deleted listing is invisible
to everyone, including its owner, and its booking history is
retained. The slug is generated once at creation and never changes
on title edits.

## Visibility and privacy

- Search and direct access show only `PUBLISHED` listings to
  guests and other users. Draft/paused/archived/under-review/
  removed listings return 404 to non-owners (403 only when the
  listing is published and the action is owner-only, so hidden
  listings do not leak their existence).
- Public responses never include `replacementValue` or the owner's
  email. The owner detail adds `replacementValue` and
  `bookingTermsLocked`. The owner summary is id, display name,
  approximate area and avatar URL only.
- Exact addresses and phone numbers are never collected; the
  public field is the approximate pickup area.

## Booking-terms lock

Once a booking is APPROVED or later and still holds the item
(APPROVED, READY_FOR_PICKUP, ACTIVE, RETURN_REQUESTED, or
DISPUTED with `returnedAt` null), the agreed terms are locked.
A post-return dispute alone does not lock terms; a later
approved booking locks them on its own:
`pickupArea`, `rules`, `optionalFee`, `lendingMode`,
`includedAccessories`. A PENDING booking does not lock. The lock
compares values, not presence: resubmitting the stored values
unchanged (what the edit form sends for its disabled locked fields)
succeeds, so a title-only save works; only an actual change is
rejected with 409 `BOOKING_TERMS_LOCKED` and per-field details.
The edit form also omits locked fields from its PATCH payload.

## Fees

- `FREE` listings must not carry a fee; `FEE` listings need a fee
  greater than 0. A fee sent together with `FREE` is rejected
  (400 `VALIDATION_ERROR`); switching `FEE` → `FREE` without a fee
  clears the stored fee.
- The fee is informational only in this phase (blueprint §5.2);
  no payment is taken.

## Availability blocks

`PUT /api/v1/listings/:id/availability-blocks` replaces all blocks
for a listing (an empty array clears them). Each block needs
`startAt < endAt`, `endAt` in the future, and no overlap with the
other blocks in the same request; a block overlapping a confirmed
booking is rejected with 409 `AVAILABILITY_CONFLICT`. Blocks are
advisory until Phase 5. `GET /api/v1/listings/:id/availability`
returns the blocks (reasons to the owner only) plus the confirmed
booked ranges, so a borrower can see when an item is taken without
learning who took it.

## Optional fields

PATCH updates only the fields present in the request. An emptied
optional field keeps its old value — clearing an optional field is
not supported in this phase (a known limitation; the form says so
in the UI copy where it matters).

## Email verification and listings

An unverified but ACTIVE user can create listings. The blueprint
does not require email verification for listing creation, and no
other Phase 4 flow gates on it either. If the owner later decides
verified-only listing is required, it is a one-line service check
plus tests, not a redesign.

## Endpoints

Blueprint §11.3, plus additions marked here. All under `/api/v1`.

| Method   | Route                               | Notes                                                     |
| -------- | ----------------------------------- | --------------------------------------------------------- |
| `GET`    | `/categories`                       | active categories only, name order                        |
| `GET`    | `/listings`                         | public search (see `search.md`)                           |
| `GET`    | `/listings/mine`                    | (addition) owner's listings, optional `status`, paginated |
| `GET`    | `/listings/:slug`                   | public detail; owner sees private fields                  |
| `POST`   | `/listings`                         | auth + CSRF; creates a DRAFT                              |
| `PATCH`  | `/listings/:id`                     | owner only; locked terms compare values                   |
| `POST`   | `/listings/:id/publish`             | explicit transition                                       |
| `POST`   | `/listings/:id/pause`               | explicit transition                                       |
| `POST`   | `/listings/:id/archive`             | explicit transition                                       |
| `DELETE` | `/listings/:id`                     | (addition) soft delete, refused with an active booking    |
| `POST`   | `/listings/:id/images`              | multipart `image`; see `images.md`                        |
| `DELETE` | `/listings/:id/images/:imageId`     | owner only                                                |
| `GET`    | `/listings/:slug/images/:imageId`   | (addition) controlled serving route                       |
| `GET`    | `/listings/:id/availability`        | blocks + booked ranges                                    |
| `PUT`    | `/listings/:id/availability-blocks` | replace all blocks                                        |

The booking CTA on the detail page is the real request form for
logged-in non-owners (Phase 5: start/end dates, optional
message, pickup-rule acceptance) and a login link for guests —
no fake booking flow.

## Frontend pages

- `/` — hero search, recently listed, categories from the API.
- `/browse` — search + filters in the URL (shareable), clear
  filters, pagination, empty/error states.
- `/listings/:slug` — gallery, details, owner summary, availability.
- `/my-listings` — owner list with status filter and contextual
  publish/pause/archive/delete actions.
- `/listings/new`, `/listings/:slug/edit` — create/edit form with
  photo upload and blocked-dates editor. The create form and the
  edit form are the same component, remounted per listing (keyed by
  slug) so the `?created=1` notice and the prefill state reset when
  the listing changes.

## Tests

- Unit: slug generation, tsquery sanitization (incl. Bangla
  combining marks), listing policy, image validation and
  processing (resize, EXIF strip, truncated/oversized rejection),
  DTO metadata.
- E2E (43 + 3 regression tests in `test/listings.e2e-spec.ts`):
  search/filters/pagination/date filter, create/transition/update/
  delete rules, IDOR, hidden states, booking-terms lock (changed
  vs unchanged values, FEE → FREE), image upload/delete/limits/
  cache headers, availability blocks, my listings, suspended users.
- Frontend Vitest: browse page, create form, detail page
  (owner / non-owner / guest branches).
- Playwright: guest browse/search/detail; owner
  create → photograph → publish → pause; mobile register +
  create + reload persistence + no horizontal overflow.
