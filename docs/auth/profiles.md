# BorrowBox — profiles

Phase 3. Blueprint §5.1, §11.2, §12.2, §12.6. All routes under
`/api/v1`.

## Private profile — `GET /users/me`, `PATCH /users/me`

Authenticated only. There is **no user-id parameter** on private
routes, by design: the server always uses the session's user, so
there is no ID to tamper with (IDOR by construction).

`GET /users/me` returns:

```json
{
  "id": "…",
  "displayName": "Ayesha Rahman",
  "email": "ayesha.demo@borrowbox.local",
  "emailVerified": false,
  "role": "USER",
  "status": "ACTIVE",
  "createdAt": "…",
  "profile": {
    "bio": null,
    "approximateArea": "Dhanmondi, Dhaka",
    "preferredContact": "IN_APP",
    "timezone": "Asia/Dhaka",
    "avatarUrl": null
  }
}
```

`PATCH /users/me` accepts only `displayName` (2–50, no control
characters), `bio` (≤500), `approximateArea` (≤120 — never an exact
address), `preferredContact` (`IN_APP`/`EMAIL`/`PHONE`) and
`timezone` (≤64). Any other property (`email`, `role`, `status`,
…) is rejected with 400 `VALIDATION_ERROR` — the allowlist is
enforced by the global validation pipe, not by the service.

Email change is **not implemented** in Phase 3 (no blueprint
endpoint; it needs its own verification flow).

## Public profile — `GET /users/:id/public`

Unauthenticated. Returns exactly five fields, nothing else:

```json
{
  "id": "…",
  "displayName": "Ayesha Rahman",
  "bio": "…",
  "approximateArea": "Dhanmondi, Dhaka",
  "avatarUrl": null,
  "memberSince": "…"
}
```

No email, role, status, password hash or moderation note is ever
returned. Unknown users, SUSPENDED users and DELETION_PENDING
users return 404; LIMITED users are still public. The e2e spec
asserts the exact key set, so a future field cannot leak silently.

## Password change — `PATCH /users/me/password`

Requires the current password (re-authentication for a sensitive
change). Wrong current password → 401 `INVALID_CURRENT_PASSWORD`.
On success the new password takes effect immediately, **other
sessions are revoked and the current session is rotated** (the
caller stays logged in; every other device is logged out).

## Account deletion — `DELETE /users/me`

Requires the current password and an optional reason (≤500).
Creates an `account_deletion_requests` row (status PENDING), sets
the account to DELETION_PENDING, revokes **all** sessions and logs
the caller out. The response message is "Your account deletion has
been requested. Your account is now pending deletion and you have
been logged out." Actual erasure/anonymisation is a later
admin/retention process — this endpoint only records the request.
There is no cancel-deletion endpoint in Phase 3. A DELETION_PENDING
account cannot log in and its public profile returns 404.

## Avatar — `POST /users/me/avatar`, `GET /users/:id/avatar`

- Upload: multipart field `avatar`, JPEG/PNG/WebP only, ≤5 MB
  (the `MAX_UPLOAD_BYTES` limit). The file type is checked by
  **magic bytes** (JPEG `FF D8 FF`, PNG signature, WebP
  `RIFF....WEBP`), never by the browser-supplied MIME type or the
  extension alone. Invalid → 400 `INVALID_IMAGE`; oversized →
  413 `FILE_TOO_LARGE`; no file → 400.
- Storage: random UUID filename + detected extension under
  `UPLOAD_DIR/avatars/`; the previous avatar file is removed
  best-effort. The key is validated against a strict pattern
  (`UUID.(jpg|jpeg|png|webp)`) before serving, so path traversal
  is impossible.
- Serving: `GET /users/:id/avatar` returns the bytes with the
  matching content type, or 404 when the user has no avatar.
- **Limitation: EXIF metadata is not stripped.** No re-encoder
  (sharp) is in the tree. A re-encode step belongs in Phase 4's
  upload work; until then, avatar photos may carry camera
  metadata. Users should not upload photos containing sensitive
  location data.

## Frontend pages

`/register`, `/login`, `/forgot-password`, `/reset-password`,
`/verify-email`, `/profile`, `/profile/password`,
`/profile/delete`, `/users/:id`. All forms show API field errors
inline, disable the submit button while busy (no double submit),
and keep the user's input on error. After verification the auth
context is refreshed, so the profile page shows the verified state
without a reload.
