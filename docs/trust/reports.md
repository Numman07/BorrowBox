# Reports and evidence (Phase 8)

Blueprint §5.7, §11.5, §14. Anyone with an account can report
a user, a listing, a booking, a message or a review. Reports
are the community's safety valve: they go to the moderator
queue, they never auto-hide anything, and the reporter is
never told who handled the report.

## Endpoints

All under `/api/v1/reports`, session + CSRF required. Guests
get 401.

| Method | Route                                 | Notes                                                                    |
| ------ | ------------------------------------- | ------------------------------------------------------------------------ |
| `POST` | `/reports`                            | 201; one open report per reporter + target                               |
| `POST` | `/reports/:id/evidence`               | reporter only, while the report is `OPEN` or `IN_REVIEW`; 201            |
| `GET`  | `/reports/:id/evidence/:attachmentId` | reporter or moderator/admin; private, `Cache-Control: private, no-store` |

## What can be reported

`REPORTABLE_TARGET_TYPES` is `USER`, `LISTING`, `MESSAGE`,
`BOOKING`, `REVIEW`. Reports and disputes are deliberately
not reportable — a report is a new concern, not a way to
appeal an existing one.

## Validation

- `targetType` must be one of the reportable types, `targetId`
  a UUID, `reason` one of the seven `ReportReason` values
  (`SCAM_SUSPICION`, `UNSAFE_ITEM`, `INACCURATE_LISTING`,
  `HARASSMENT`, `PROHIBITED_ITEM`, `SUSPICIOUS_BEHAVIOUR`,
  `OTHER`), and `description` a trimmed 1–2000 character
  account of what happened.
- **Self-reports** are 400: "You cannot report yourself."
- **Target visibility:** the target must exist and be visible
  to the reporter. A listing must be `PUBLISHED` (or the
  reporter's own, or the reporter is staff); a booking or a
  message must belong to a booking the reporter participates
  in (or the reporter is staff); a review must be `APPROVED`
  (or the reporter is the reviewer/reviewee, or staff). Any
  other case is 404, so the target's existence never leaks.
- **Duplicates:** one open report per reporter + target. A
  second report while the first is `OPEN` or `IN_REVIEW` is
  409 `REPORT_ALREADY_OPEN`. A different reporter may report
  the same target, and the same reporter may report a
  different target. Once a report is closed
  (`ACTION_TAKEN`/`DISMISSED`), the same reporter may report
  the same target again if the problem returns.

## Evidence

Report evidence reuses the Phase 6 booking-evidence pipeline
exactly: JPEG/PNG/WebP only, ≤5 MB, magic bytes, sharp
re-encode with EXIF stripped, at most 8 photos per report
(pre-count plus an in-transaction recount under a row lock),
orphan files deleted on a failed insert. Evidence is never
public: only the reporter and moderators/admins can download
it, and there is no delete endpoint (a report's evidence is
part of its record).

## Handling

Reports are handled in the admin area (see `admin.md`):
assign, take into review, close with a note, or dismiss with
a note. Closing without a note is refused — every closed
report carries the moderator's reason in the audit log. A
report never changes a listing, user or booking by itself;
the moderator takes the separate action (hide, limit,
suspend) that the report justifies.
