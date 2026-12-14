# Listing images (Phase 4)

Blueprint §5.2, §12.4. Local storage adapter only; no external
service. Seed placeholder SVGs are not user uploads and are served
read-only through the same route when their listing is visible.

## Rules

- JPEG, PNG, WebP only; SVG, GIF, executables and text are rejected.
- At most 5 MB per file (`MAX_UPLOAD_BYTES`), at most 8 images per
  listing (`MAX_IMAGES_PER_LISTING`).
- Extension, MIME type and magic bytes must agree; the file must
  decode and must be at most 8000 px on either side.

## Processing

Every accepted upload is re-encoded with sharp
(`apps/api/src/storage/image-processing.ts`):

- decoded fully first, so truncated files are rejected instead of
  stored;
- resized to fit inside 1600×1600 px without enlargement;
- re-encoded in the same format at quality 85;
- EXIF and all other metadata stripped (no `withMetadata()` call),
  so location and camera data never leaves the server.

The re-encoded bytes differ from the input even for a valid image;
the upload e2e tests assert the output dimensions and that an
`BorrowBoxTestCamera` EXIF tag present before processing is absent
after it. Avatars (Phase 3) are deliberately **not** re-encoded —
their e2e test asserts exact bytes — and that difference is
documented in `docs/auth/profiles.md`.

## Storage

- Random UUID filename + detected extension, under
  `UPLOAD_DIR/listings/`; storage key `listings/<uuid>.<ext>`.
- `isSafeListingImageKey` / `isSafeSeedImageKey` reject any key
  outside those two shapes, so a crafted key can never escape the
  directories (no path traversal).
- The file is written first and the row inserted second; if the
  insert fails, the orphan file is deleted again, so a failed
  upload leaves neither a file nor a row.
- The 8-image limit is checked before the write (fast path) and
  rechecked inside the insert transaction, which first takes a
  `SELECT ... FOR UPDATE` row lock on the listing — two simultaneous
  uploads cannot both pass the count check.
- Deleting an image removes the row, then the file best-effort.
  Deleting a seed SVG row never deletes the seed file (the storage
  delete only accepts uploaded keys).

## Serving and caching

`GET /api/v1/listings/:slug/images/:imageId` is the only public
route. It first applies the listing visibility rule (non-published
listings are visible to their owner only), then checks the image
belongs to that listing, then resolves the storage key.

- Published listing images: `Cache-Control: public, max-age=86400`.
- Draft/paused/archived images (owner-only): `Cache-Control:
private, no-store`, so a shared cache can never store them.

## Frontend

The edit page uploads one file per request, sequentially. If an
upload in the middle fails, the files that already succeeded are
removed from the selection, so retrying uploads only the remaining
files and never duplicates a photo. The owner sees the count
(`n / 8`), previews, and per-image remove buttons.
