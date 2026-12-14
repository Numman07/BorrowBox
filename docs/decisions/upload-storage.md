# ADR: Upload storage — local filesystem, re-encoded, private evidence

Phase 10 (13 Dec 2026). Blueprint §5.3, §12.4.

## Decision

- **Listing photos, avatars and evidence are stored on the
  local filesystem** under `UPLOAD_DIR` (default `./uploads`),
  in separate subdirectories (`listings/`, `avatars/`,
  `evidence/`), with random storage names. No object storage
  (S3 or equivalent) in v1 — the product is free and local,
  and the blueprint keeps storage simple.
- **Listing and evidence images are re-encoded with sharp**
  (max 1600 px) and EXIF is stripped, so location data and
  other metadata never leave the uploader's device. Only
  JPEG/PNG/WebP are accepted, validated by magic bytes (not
  the extension), ≤ 5 MB, max 8 per listing/booking/report.
- **Avatars are NOT re-encoded or EXIF-stripped** — a
  documented limitation (the avatar path predates the image
  pipeline and was never moved onto it).
- **Visibility is enforced by the route, not the filename:**
  listing photos are public by design; booking/report evidence
  is served only to the reporter or staff (`Cache-Control:
private, no-store`). Random names are not a security
  mechanism — the session check is.
- **Orphan files are deleted on failure** (a failed upload
  removes the file it created), and the local mail outbox
  lives under the same `uploads/` tree in development only.

## Alternatives considered

- **Object storage (S3-compatible):** rejected for v1 — it
  needs a paid account or a self-hosted service, and the
  blueprint's free-to-run requirement rules it out. The
  `StorageService` is the single seam: swapping the backend
  means changing that service and its config, not the
  controllers.
- **Database blobs:** rejected — large objects bloat backups
  and the database, and the app already serves files through
  HTTP with cache headers.
- **Keeping the original file untouched:** rejected for
  listings/evidence — EXIF location data in a community
  lending app is a privacy risk (the uploader's home is
  literally in the photo metadata).

## Consequences

- The upload directory must be backed up (or accepted as
  regenerable — listing photos are not, so back it up) and
  must be persistent across deploys (a volume, not the app
  directory).
- The snapshot zips exclude `uploads/` (test uploads and the
  local mail outbox are not source); a fresh install starts
  with an empty upload directory.
- `Attachment` rows can outlive their booking (polymorphic
  target, no DB FK) and block uploader deletion via Restrict
  — test cleanups delete attachments first; see the Phase 8
  report.
