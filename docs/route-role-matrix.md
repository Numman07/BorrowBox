# Route / role matrix (review batch 2)

Generated from controller guards; OpenAPI is the contract
(116 operations). Summary by area:

| Area                                                                         | Guest            | Member          | Moderator       | Admin (MFA verified) |
| ---------------------------------------------------------------------------- | ---------------- | --------------- | --------------- | -------------------- |
| Health, categories, search, public profile/listings/reviews, settings/public | yes              | yes             | yes             | yes                  |
| Listing detail/availability/images                                           | optional session | yes             | yes             | yes                  |
| Auth entry (register/login/reset/verify/confirm-email-change)                | CSRF only        | CSRF only       | CSRF only       | CSRF only            |
| Profile, email change, MFA enroll/verify, notification prefs                 | no               | own             | own             | own                  |
| Listings create/edit, bookings, messages, saved, reports, support tickets    | no               | own/participant | own/participant | own/participant      |
| Support staff queue, moderation, report/dispute cases                        | no               | no              | yes             | yes                  |
| Settings, deletion queue, audit verify, user role/status, dashboard          | no               | no              | no              | yes                  |

Admin routes additionally require confirmed MFA and an
MFA-verified session. Ownership checks apply inside member
routes; denied mutations must not change stored rows/files.
