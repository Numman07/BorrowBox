/**
 * Shared image validation (blueprint §12.4).
 *
 * Only JPEG, PNG and WebP are accepted. The type is detected from
 * the file signature (magic bytes) — the browser-supplied MIME type
 * and the filename extension are never trusted. This module is the
 * single home for these rules; the avatar upload in UsersService
 * uses the same detection.
 */
export const IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

export type ImageMimeType = (typeof IMAGE_MIME_TYPES)[number];

const MAGIC_BYTES: Array<{ mime: ImageMimeType; ext: string; bytes: number[] }> = [
  { mime: 'image/jpeg', ext: 'jpg', bytes: [0xff, 0xd8, 0xff] },
  { mime: 'image/png', ext: 'png', bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
];

/**
 * Detect an image type from its file signature (magic bytes).
 * WebP is RIFF....WEBP (bytes 0–3 RIFF, bytes 8–11 WEBP).
 * Returns null when the signature matches no accepted type —
 * including SVG, GIF and executables, which are never uploads.
 */
export function detectImageType(buffer: Buffer): { mime: ImageMimeType; ext: string } | null {
  for (const candidate of MAGIC_BYTES) {
    if (candidate.bytes.every((b, i) => buffer[i] === b)) {
      return { mime: candidate.mime, ext: candidate.ext };
    }
  }
  if (
    buffer.length >= 12 &&
    buffer[0] === 0x52 && // R
    buffer[1] === 0x49 && // I
    buffer[2] === 0x46 && // F
    buffer[3] === 0x46 && // F
    buffer[8] === 0x57 && // W
    buffer[9] === 0x45 && // E
    buffer[10] === 0x42 && // B
    buffer[11] === 0x50 // P
  ) {
    return { mime: 'image/webp', ext: 'webp' };
  }
  return null;
}

/** MIME type for a stored image extension. */
export function mimeForExtension(ext: string): ImageMimeType | 'image/svg+xml' | null {
  switch (ext) {
    case 'jpg':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'webp':
      return 'image/webp';
    case 'svg':
      return 'image/svg+xml';
    default:
      return null;
  }
}

/** An uploaded file as Multer delivers it (the controllers type
 * it narrowly; the extra fields are present at runtime). */
export interface UploadedImageFile {
  buffer: Buffer;
  size: number;
  mimetype?: string;
  originalname?: string;
}

/**
 * The declared type must agree with the detected signature
 * (correction C, blueprint §12.4). The signature decides what
 * the file is; a declared MIME or extension that disagrees with
 * it is rejected as inconsistent instead of silently trusted.
 * A missing declared MIME or extension is tolerated (some
 * clients send none); a declared value outside the accepted
 * image types is not.
 */
export function declaredMatchesDetected(
  file: UploadedImageFile,
  detected: { mime: ImageMimeType; ext: string },
): boolean {
  if (file.mimetype !== undefined && !IMAGE_MIME_TYPES.includes(file.mimetype as ImageMimeType)) {
    return false;
  }
  if (file.mimetype !== undefined && file.mimetype !== detected.mime) return false;
  const name = file.originalname ?? '';
  const dot = name.lastIndexOf('.');
  if (dot > 0) {
    const ext = name.slice(dot + 1).toLowerCase();
    if (mimeForExtension(ext) !== detected.mime) return false;
  }
  return true;
}

/** Uploaded listing-image storage keys are always
 * `listings/<uuid>.<ext>`. Only this shape is ever accepted, so a
 * path traversal through a storage key is impossible. */
export function isSafeListingImageKey(key: string): boolean {
  return /^listings\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/.test(
    key,
  );
}

/** Seed placeholder images are `seed-assets/<name>.svg` (Phase 2
 * seed data — never user uploads). Only this shape is accepted. */
export function isSafeSeedImageKey(key: string): boolean {
  return /^seed-assets\/[A-Za-z0-9._-]+\.svg$/.test(key);
}

/** Private evidence storage keys are always
 * `evidence/<uuid>.<ext>`. Only this shape is ever accepted, so a
 * path traversal through a storage key is impossible. Evidence
 * is never served by the public listing-image route. */
export function isSafeEvidenceKey(key: string): boolean {
  return /^evidence\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/.test(
    key,
  );
}

/** Avatar storage keys are always `avatars/<uuid>.<ext>` in the
 * database driver; the profile row keeps the bare `<uuid>.<ext>`
 * filename. Only this shape is ever accepted. */
export function isSafeAvatarStorageKey(key: string): boolean {
  return /^avatars\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/.test(
    key,
  );
}

/** Private identity (NID) photo keys are always
 * `identity/<uuid>.<ext>`. Only this shape is ever accepted.
 * Identity photos are the most sensitive files in the system:
 * they are never served by any public route, only to an
 * MFA-verified admin through the audited review route. */
export function isSafeIdentityKey(key: string): boolean {
  return /^identity\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/.test(
    key,
  );
}
