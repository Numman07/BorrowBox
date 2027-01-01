import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Env } from '../config/env.validation';
import {
  isSafeAvatarStorageKey,
  isSafeEvidenceKey,
  isSafeIdentityKey,
  isSafeListingImageKey,
  isSafeSeedImageKey,
  mimeForExtension,
} from './image-validation';
import type { ProcessedImage } from './image-processing';

/**
 * Storage adapter (blueprint §12.4, §10 storage adapter).
 *
 * Two drivers, selected by STORAGE_DRIVER:
 * - `local` (default, development/tests): listing images live
 *   under UPLOAD_DIR/listings/, private evidence under
 *   UPLOAD_DIR/evidence/, avatars under UPLOAD_DIR/avatars/,
 *   all with random UUID names.
 * - `supabase`: the same keys, but the bytes live in a private
 *   Supabase Storage bucket, so uploads survive hosts whose
 *   local disk is wiped on restart. The bucket is never public:
 *   the API downloads with the service-role key and serves the
 *   bytes only through its authorized routes.
 *
 * Seed placeholder SVGs live under apps/api/prisma/seed-assets/
 * and are read-only files in both drivers. Files are served only
 * through the controlled routes, which check visibility /
 * participation first; private evidence is never served by the
 * public image route.
 */
@Injectable()
export class StorageService {
  constructor(private readonly config: ConfigService<Env, true>) {}

  private get supabaseDriver(): boolean {
    return this.config.get('STORAGE_DRIVER', { infer: true }) === 'supabase';
  }

  private supabaseObjectUrl(key: string): string {
    const base = this.config.get('SUPABASE_URL', { infer: true });
    const bucket = this.config.get('SUPABASE_STORAGE_BUCKET', { infer: true });
    return `${base}/storage/v1/object/${bucket}/${key}`;
  }

  private supabaseHeaders(): Record<string, string> {
    const key = this.config.get('SUPABASE_SERVICE_ROLE_KEY', { infer: true });
    return { authorization: `Bearer ${key}`, apikey: key };
  }

  private listingsDir(): string {
    return join(this.config.get('UPLOAD_DIR', { infer: true }), 'listings');
  }

  /** Private evidence lives in its own directory, never under
   * listings/, and is served only through the participant-only
   * evidence route (never the public image route). */
  private evidenceDir(): string {
    return join(this.config.get('UPLOAD_DIR', { infer: true }), 'evidence');
  }

  /** Identity (NID) photos: private directory, admin-only
   * audited serving route, never public. */
  private identityDir(): string {
    return join(this.config.get('UPLOAD_DIR', { infer: true }), 'identity');
  }

  private avatarsDir(): string {
    return join(this.config.get('UPLOAD_DIR', { infer: true }), 'avatars');
  }

  /** Seed SVGs sit next to the Prisma schema, in src/ and dist/. */
  private seedAssetsDir(): string {
    return join(__dirname, '..', '..', 'prisma', 'seed-assets');
  }

  private async save(key: string, dir: string, image: ProcessedImage): Promise<string> {
    if (this.supabaseDriver) {
      const response = await fetch(this.supabaseObjectUrl(key), {
        method: 'POST',
        headers: { ...this.supabaseHeaders(), 'content-type': image.mime },
        body: new Uint8Array(image.buffer),
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        throw new Error(
          `Supabase storage upload failed (${response.status}): ${detail.slice(0, 300)}`,
        );
      }
      return key;
    }
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, key.slice(key.indexOf('/') + 1)), image.buffer);
    return key;
  }

  /** Strict delete: confirmed absence is success, any other
   * failure throws so durable cleanup jobs record and retry it
   * (review R2). */
  private async remove(key: string, dir: string): Promise<void> {
    if (this.supabaseDriver) {
      const response = await fetch(this.supabaseObjectUrl(key), {
        method: 'DELETE',
        headers: this.supabaseHeaders(),
        signal: AbortSignal.timeout(30_000),
      });
      // Confirmed absence is success (strict-delete contract).
      if (!response.ok && response.status !== 404) {
        const detail = await response.text().catch(() => '');
        throw new Error(
          `Supabase storage delete failed (${response.status}): ${detail.slice(0, 300)}`,
        );
      }
      return;
    }
    await rm(join(dir, key.slice(key.indexOf('/') + 1)), { force: true });
  }

  /** Store a processed listing image. Returns its storage key
   * (`listings/<uuid>.<ext>`). */
  async saveListingImage(image: ProcessedImage): Promise<string> {
    return this.save(`listings/${randomUUID()}.${image.ext}`, this.listingsDir(), image);
  }

  /** Remove a stored listing image (strict, see above). */
  async deleteListingImage(key: string): Promise<void> {
    if (!isSafeListingImageKey(key)) throw new Error(`Unsafe listing image key: ${key}`);
    await this.remove(key, this.listingsDir());
  }

  /** Store a processed evidence image. Returns its storage key
   * (`evidence/<uuid>.<ext>`). */
  async saveEvidenceImage(image: ProcessedImage): Promise<string> {
    return this.save(`evidence/${randomUUID()}.${image.ext}`, this.evidenceDir(), image);
  }

  /** Remove a stored evidence image (strict, see above). */
  async deleteEvidenceImage(key: string): Promise<void> {
    if (!isSafeEvidenceKey(key)) throw new Error(`Unsafe evidence key: ${key}`);
    await this.remove(key, this.evidenceDir());
  }

  /** Store a processed identity (NID) photo. Returns its
   * storage key (`identity/<uuid>.<ext>`). */
  async saveIdentityImage(image: ProcessedImage): Promise<string> {
    return this.save(`identity/${randomUUID()}.${image.ext}`, this.identityDir(), image);
  }

  /** Remove a stored identity photo (strict, see above). */
  async deleteIdentityImage(key: string): Promise<void> {
    if (!isSafeIdentityKey(key)) throw new Error(`Unsafe identity key: ${key}`);
    await this.remove(key, this.identityDir());
  }

  /** Resolve an identity storage key for the admin-only
   * serving route. Returns null outside the identity shape. */
  resolveIdentity(key: string): { path: string; mime: string } | null {
    if (!isSafeIdentityKey(key)) return null;
    const ext = key.slice(key.lastIndexOf('.') + 1);
    const mime = mimeForExtension(ext);
    if (mime === null) return null;
    if (this.supabaseDriver) return { path: key, mime };
    return { path: join(this.identityDir(), key.slice('identity/'.length)), mime };
  }

  /** Store a processed avatar image. Returns the bare filename
   * (`<uuid>.<ext>`) kept on the profile row. */
  async saveAvatarImage(image: ProcessedImage): Promise<string> {
    const key = await this.save(`avatars/${randomUUID()}.${image.ext}`, this.avatarsDir(), image);
    return key.slice('avatars/'.length);
  }

  /** Remove a stored avatar image by its bare filename. */
  async deleteAvatarImage(fileName: string): Promise<void> {
    const key = `avatars/${fileName}`;
    if (!isSafeAvatarStorageKey(key)) throw new Error(`Unsafe avatar key: ${fileName}`);
    await this.remove(key, this.avatarsDir());
  }

  /**
   * Resolve an evidence storage key for the serving route.
   * Returns null for any key outside the evidence shape. In the
   * supabase driver `path` is the storage key itself, read back
   * by readImageFile; locally it is the file path.
   */
  resolveEvidence(key: string): { path: string; mime: string } | null {
    if (!isSafeEvidenceKey(key)) return null;
    const ext = key.slice(key.lastIndexOf('.') + 1);
    const mime = mimeForExtension(ext);
    if (mime === null) return null;
    if (this.supabaseDriver) return { path: key, mime };
    return { path: join(this.evidenceDir(), key.slice('evidence/'.length)), mime };
  }

  /**
   * Resolve a listing-image storage key for the serving route.
   * Returns null for any key outside the two known shapes, so a
   * crafted key can never escape its directory. Seed SVGs are
   * always files; uploaded images follow the driver.
   */
  resolveListingImage(key: string): { path: string; mime: string } | null {
    if (isSafeListingImageKey(key)) {
      const ext = key.slice(key.lastIndexOf('.') + 1);
      const mime = mimeForExtension(ext);
      if (mime === null) return null;
      if (this.supabaseDriver) return { path: key, mime };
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

  /** Resolve an avatar bare filename for the serving route. */
  resolveAvatar(fileName: string): { path: string; mime: string } | null {
    const key = `avatars/${fileName}`;
    if (!isSafeAvatarStorageKey(key)) return null;
    const ext = fileName.slice(fileName.lastIndexOf('.') + 1);
    const mime = mimeForExtension(ext);
    if (mime === null) return null;
    if (this.supabaseDriver) return { path: key, mime };
    return { path: join(this.avatarsDir(), fileName), mime };
  }

  /**
   * Read an image resolved by resolveListingImage /
   * resolveEvidence / resolveAvatar. A key-shaped path is read
   * from Supabase Storage; anything else is a local file path.
   * A missing file is a 404, never a 500: the row pointing at
   * it can outlive the bytes (e.g. uploads from before the
   * supabase driver was enabled on an ephemeral disk).
   */
  async readImageFile(path: string): Promise<Buffer> {
    if (
      isSafeListingImageKey(path) ||
      isSafeEvidenceKey(path) ||
      isSafeAvatarStorageKey(path) ||
      isSafeIdentityKey(path)
    ) {
      const response = await fetch(this.supabaseObjectUrl(path), {
        headers: this.supabaseHeaders(),
        signal: AbortSignal.timeout(30_000),
      });
      if (response.status === 400 || response.status === 404) {
        throw new NotFoundException({ code: 'NOT_FOUND', message: 'Image not found.' });
      }
      if (!response.ok) {
        throw new Error(`Supabase storage download failed (${response.status})`);
      }
      return Buffer.from(await response.arrayBuffer());
    }
    try {
      return await readFile(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new NotFoundException({ code: 'NOT_FOUND', message: 'Image not found.' });
      }
      throw error;
    }
  }
}
