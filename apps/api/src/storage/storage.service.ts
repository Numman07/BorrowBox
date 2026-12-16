import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Env } from '../config/env.validation';
import {
  isSafeEvidenceKey,
  isSafeListingImageKey,
  isSafeSeedImageKey,
  mimeForExtension,
} from './image-validation';
import type { ProcessedImage } from './image-processing';

/**
 * Local storage adapter (blueprint §12.4, §10 storage adapter).
 *
 * Listing images live under UPLOAD_DIR/listings/ with random UUID
 * names; seed placeholder SVGs live under apps/api/prisma/
 * seed-assets/ and are read-only. Files are stored outside any
 * executable web root and are served only through the controlled
 * listing-image route, which checks listing visibility first.
 * Private evidence (Phase 6/8 attachments) uses a different
 * directory and is never served by the public image route.
 */
@Injectable()
export class StorageService {
  constructor(private readonly config: ConfigService<Env, true>) {}

  private listingsDir(): string {
    return join(this.config.get('UPLOAD_DIR', { infer: true }), 'listings');
  }

  /** Private evidence lives in its own directory, never under
   * listings/, and is served only through the participant-only
   * evidence route (never the public image route). */
  private evidenceDir(): string {
    return join(this.config.get('UPLOAD_DIR', { infer: true }), 'evidence');
  }

  /** Seed SVGs sit next to the Prisma schema, in src/ and dist/. */
  private seedAssetsDir(): string {
    return join(__dirname, '..', '..', 'prisma', 'seed-assets');
  }

  /** Store a processed listing image. Returns its storage key
   * (`listings/<uuid>.<ext>`). */
  async saveListingImage(image: ProcessedImage): Promise<string> {
    const dir = this.listingsDir();
    await mkdir(dir, { recursive: true });
    const key = `listings/${randomUUID()}.${image.ext}`;
    await writeFile(join(dir, key.slice('listings/'.length)), image.buffer);
    return key;
  }

  /** Remove a stored listing image. Strict: confirmed absence
   * is success, any other failure throws so durable cleanup
   * jobs record and retry it (review R2). */
  async deleteListingImage(key: string): Promise<void> {
    if (!isSafeListingImageKey(key)) throw new Error(`Unsafe listing image key: ${key}`);
    await rm(join(this.listingsDir(), key.slice('listings/'.length)), { force: true });
  }

  /** Store a processed evidence image. Returns its storage key
   * (`evidence/<uuid>.<ext>`). */
  async saveEvidenceImage(image: ProcessedImage): Promise<string> {
    const dir = this.evidenceDir();
    await mkdir(dir, { recursive: true });
    const key = `evidence/${randomUUID()}.${image.ext}`;
    await writeFile(join(dir, key.slice('evidence/'.length)), image.buffer);
    return key;
  }

  /** Remove a stored evidence image (strict, see above). */
  async deleteEvidenceImage(key: string): Promise<void> {
    if (!isSafeEvidenceKey(key)) throw new Error(`Unsafe evidence key: ${key}`);
    await rm(join(this.evidenceDir(), key.slice('evidence/'.length)), { force: true });
  }

  /**
   * Resolve an evidence storage key to a file on disk.
   * Returns null for any key outside the evidence shape.
   */
  resolveEvidence(key: string): { path: string; mime: string } | null {
    if (!isSafeEvidenceKey(key)) return null;
    const ext = key.slice(key.lastIndexOf('.') + 1);
    const mime = mimeForExtension(ext);
    if (mime === null) return null;
    return { path: join(this.evidenceDir(), key.slice('evidence/'.length)), mime };
  }

  /**
   * Resolve a listing-image storage key to a file on disk.
   * Returns null for any key outside the two known shapes, so a
   * crafted key can never escape its directory.
   */
  resolveListingImage(key: string): { path: string; mime: string } | null {
    if (isSafeListingImageKey(key)) {
      const ext = key.slice(key.lastIndexOf('.') + 1);
      const mime = mimeForExtension(ext);
      if (mime === null) return null;
      return { path: join(this.listingsDir(), key.slice('listings/'.length)), mime };
    }
    if (isSafeSeedImageKey(key)) {
      return {
        path: join(this.seedAssetsDir(), key.slice('seed-assets/'.length)),
        mime: 'image/svg+xml',
      };
    }
    return null;
  }

  /** Read an image file resolved by resolveListingImage. */
  async readImageFile(path: string): Promise<Buffer> {
    return readFile(path);
  }
}
