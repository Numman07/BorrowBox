# BorrowBox — user guide

Phase 10 (release candidate). How to use BorrowBox: list, find,
request, hand over, return, review and report. The app is in
English; the legal pages are plain-language drafts (see the
notice on each page).

## Getting started

1. **Register** — email, display name, password. You get a
   verification email (in local development it lands in the
   local outbox, never a real inbox). You can browse and list
   without verifying, but verify when you can.
2. **Complete your profile** — approximate area (never your
   exact address), an optional bio and avatar. Your exact home
   address and phone number are never shown to anyone.
3. **Log in** — your session lasts 7 days; you can log out
   from any device from your profile, and changing your
   password logs out every session.

## Listing an item

- **Create a listing** — title, description, category,
  condition, pickup area, and up to 8 photos (JPEG/PNG/WebP,
  ≤ 5 MB each; photos are re-encoded and location data is
  stripped). Choose Free or a lending fee, and set your booking
  rules (max days, pickup instructions).
- **Publish** — only PUBLISHED listings are visible to others.
  Pause when the item is unavailable, archive when you no
  longer lend it, delete to remove it (bookings stay in history).
- **Availability blocks** — block dates when the item is away
  or in use; overlapping confirmed bookings are impossible by
  design.
- **My listings** — see every listing and its status; edit
  while it is a draft or published (some fields lock once a
  booking is active — see `docs/listings/listings.md`).

## Finding and saving items

- **Browse** — search by text (full-text search, English and
  Bangla tokens), filter by category, condition and dates.
- **Save** — the Save button on a listing or its card adds it
  to **Saved items**. Saved listings that are hidden or removed
  disappear from the list until republished.
- **Listing detail** — photos, condition, owner, approximate
  area, availability, and the booking request form.

## Borrowing

1. **Request** — pick start and end dates (max 30 days), write
   a short message, accept the pickup rules. The owner is
   notified. You cannot request your own item.
2. **Wait for approval** — the owner approves or rejects.
   Rejected and cancelled requests do not block the dates.
3. **Pickup** — the owner marks the booking ready for pickup;
   you confirm pickup. The booking becomes ACTIVE.
4. **Return** — you request a return; the owner confirms it.
   The booking becomes COMPLETED.
5. **Review** — after completion, each side reviews the other
   (1–5 stars, optional comment). Reviews are moderated: only
   approved reviews are public, and an average appears only
   once there are at least 3 approved reviews.
6. **Messages** — every booking has its own conversation.
   Only the two participants can write; moderators can read
   for safety. Notifications appear in the bell and in
   **Notifications**; you can mark them read.

Booking states, in order: PENDING → APPROVED → READY_FOR_PICKUP
→ ACTIVE → RETURN_REQUESTED → COMPLETED. A booking can also be
REJECTED, CANCELLED, EXPIRED or DISPUTED. Requests expire if the
owner does not answer in time.

## Problems and disputes

- **Something wrong with a listing, booking, message or user?**
  Use the **Report** button on that page: pick a reason, describe
  it (up to 2000 characters), optionally attach up to 8 photos
  as private evidence (only you and staff can see them). You
  cannot report yourself, and you cannot open a second report
  on the same thing while one is open.
- **Dispute** — if a handover or return goes wrong, open a
  dispute from the booking. A moderator resolves it: the item
  is returned, compensation is agreed off-platform, no
  violation is found, an account action is taken, or it stays
  unresolved. The booking's status follows the resolution.
- **Help & safety** — `/safety` lists the borrowing rules,
  prohibited items (weapons, illegal goods, stolen goods,
  animals, perishable food, anything needing a licence you do
  not hold), safe-borrowing guidance and FAQs.
- **Account limits** — if your account is LIMITED you can still
  log in and browse, but you cannot create or change listings,
  request bookings or write messages. If it is SUSPENDED you
  cannot log in at all. A warning arrives as a notification.

## Your account and data

- **Change password** — from your profile; all sessions are
  revoked.
- **Delete your account** — request deletion from your profile.
  The request is recorded and the account enters
  DELETION_PENDING; your bookings and history are kept for
  audit (see `docs/database/schema.md` for retention rules).
- **Privacy** — BorrowBox shows only your display name and
  approximate area. Never share your exact address or phone in
  a listing; exchange contact details privately only when a
  booking is confirmed.

## Demo accounts (local only — never use in production)

- Ayesha Rahman — `ayesha.demo@borrowbox.local` / `DemoPass123!`
- Tanvir Hasan — `tanvir.demo@borrowbox.local` / `DemoPass123!`
- Nusrat Jahan — `nusrat.demo@borrowbox.local` / `DemoPass123!`

Seeded by `npm run db:seed` (idempotent). Disable or
re-password them before any real deployment.
