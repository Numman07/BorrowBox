import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PrismaService } from '../database/prisma.service';
import type { Env } from '../config/env.validation';
import { PasswordService } from '../auth/password.service';
import { SessionService, type CreatedSession } from '../auth/session.service';
import type { SessionUser } from '../auth/session.service';
import type { ChangePasswordDto, RequestDeletionDto, UpdateProfileDto } from './dto/users.dto';
import {
  toPrivateUser,
  toPublicUser,
  type PrivateUserResponse,
  type PublicUserResponse,
} from './user-serializers';

/** Avatar image types the upload accepts (blueprint §12.4). */
export const AVATAR_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

const MAGIC_BYTES: Array<{
  mime: (typeof AVATAR_MIME_TYPES)[number];
  ext: string;
  bytes: number[];
}> = [
  { mime: 'image/jpeg', ext: 'jpg', bytes: [0xff, 0xd8, 0xff] },
  { mime: 'image/png', ext: 'png', bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
];

/** Detect an image type from its file signature (magic bytes).
 * WebP is RIFF....WEBP (bytes 0–3 RIFF, bytes 8–11 WEBP). The
 * browser-supplied MIME type is never trusted (blueprint §12.4). */
export function detectImageType(
  buffer: Buffer,
): { mime: (typeof AVATAR_MIME_TYPES)[number]; ext: string } | null {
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

/** Avatar filenames are random UUIDs + a server-detected extension.
 * Only this shape is ever accepted as a storage key, so a path
 * traversal through the key is impossible. */
export function isSafeAvatarKey(key: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/.test(key);
}

/**
 * Profiles (blueprint §5.1, §11.2, §12.2, §12.6).
 *
 * - GET /users/me returns the private profile (email included).
 * - GET /users/:id/public returns only public fields; suspended
 *   and deletion-pending accounts are hidden (404).
 * - Every write checks the authenticated user — there is no
 *   user-id parameter on the private routes, so one user cannot
 *   edit another's profile by changing an ID (IDOR by design).
 * - Password change and deletion request require the current
 *   password (re-authentication, blueprint §12.1).
 */
@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
  ) {}

  private avatarDir(): string {
    return join(this.config.get('UPLOAD_DIR', { infer: true }), 'avatars');
  }

  async getPrivateProfile(userId: string): Promise<PrivateUserResponse> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (user === null) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'User not found.' });
    }
    const profile = await this.prisma.userProfile.findUnique({ where: { userId } });
    return toPrivateUser(user, profile);
  }

  async updateProfile(userId: string, dto: UpdateProfileDto): Promise<PrivateUserResponse> {
    const { displayName, ...profileFields } = dto;
    const hasProfileFields = Object.keys(profileFields).length > 0;
    const user = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.user.update({
        where: { id: userId },
        data: displayName !== undefined ? { displayName } : {},
      });
      if (hasProfileFields) {
        await tx.userProfile.upsert({
          where: { userId },
          update: profileFields,
          create: { userId, ...profileFields },
        });
      }
      return updated;
    });
    const profile = await this.prisma.userProfile.findUnique({ where: { userId } });
    return toPrivateUser(user, profile);
  }

  /**
   * Change password. Returns the rotated session (new token + CSRF)
   * so the caller can re-issue the cookies. All other sessions are
   * revoked (blueprint §12.1: invalidate sessions on password
   * change); the current session is rotated, not killed, so the
   * user stays logged in.
   */
  async changePassword(
    user: SessionUser,
    currentSessionId: string,
    dto: ChangePasswordDto,
  ): Promise<{ user: PrivateUserResponse; session: CreatedSession }> {
    const stored = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { passwordHash: true },
    });
    if (stored === null) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'User not found.' });
    }
    const matches = await this.passwords.verify(dto.currentPassword, stored.passwordHash);
    if (!matches) {
      throw new UnauthorizedException({
        code: 'INVALID_CURRENT_PASSWORD',
        message: 'Current password is incorrect.',
      });
    }
    const passwordHash = await this.passwords.hash(dto.newPassword);
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.user.update({
        where: { id: user.id },
        data: { passwordHash },
      });
      await tx.session.updateMany({
        where: { userId: user.id, id: { not: currentSessionId }, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      return row;
    });
    const rotated = await this.sessions.rotate(currentSessionId, {});
    if (rotated === null) {
      throw new UnauthorizedException({
        code: 'UNAUTHORIZED',
        message: 'Your session has expired. Please log in again.',
      });
    }
    const profile = await this.prisma.userProfile.findUnique({ where: { userId: user.id } });
    return { user: toPrivateUser(updated, profile), session: rotated };
  }

  /**
   * Request account deletion (blueprint §5.1, §12.6): the account
   * becomes DELETION_PENDING, a request row is recorded, and every
   * session is revoked (the user is logged out everywhere). The
   * actual deletion is an admin/retention process in a later phase.
   */
  async requestDeletion(user: SessionUser, dto: RequestDeletionDto): Promise<void> {
    const stored = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { passwordHash: true, status: true },
    });
    if (stored === null) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'User not found.' });
    }
    const matches = await this.passwords.verify(dto.password, stored.passwordHash);
    if (!matches) {
      throw new UnauthorizedException({
        code: 'INVALID_CURRENT_PASSWORD',
        message: 'Current password is incorrect.',
      });
    }
    if (stored.status === 'DELETION_PENDING') {
      throw new ConflictException({
        code: 'DELETION_ALREADY_REQUESTED',
        message: 'Account deletion has already been requested.',
      });
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.accountDeletionRequest.create({
        data: { userId: user.id, reason: dto.reason ?? null, status: 'PENDING' },
      });
      await tx.user.update({
        where: { id: user.id },
        data: { status: 'DELETION_PENDING' },
      });
      await tx.session.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    });
  }

  async getPublicProfile(userId: string): Promise<PublicUserResponse | null> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (user === null) return null;
    // Suspended and deletion-pending accounts are not public.
    if (user.status === 'SUSPENDED' || user.status === 'DELETION_PENDING') return null;
    const profile = await this.prisma.userProfile.findUnique({ where: { userId } });
    return toPublicUser(user, profile);
  }

  /** Validate an uploaded avatar by its file signature and store
   * it under a random name (blueprint §12.4). Returns the public
   * avatar URL. The previous avatar file is removed best-effort. */
  async uploadAvatar(userId: string, file: { buffer: Buffer; size: number }): Promise<string> {
    const detected = detectImageType(file.buffer);
    if (detected === null) {
      throw new BadRequestException({
        code: 'INVALID_IMAGE',
        message: 'Avatar must be a JPEG, PNG or WebP image.',
      });
    }
    const maxBytes = this.config.get('MAX_UPLOAD_BYTES', { infer: true });
    if (file.size > maxBytes) {
      throw new BadRequestException({
        code: 'FILE_TOO_LARGE',
        message: `Avatar must be at most ${Math.round(maxBytes / 1024 / 1024)} MB.`,
      });
    }
    const dir = this.avatarDir();
    await mkdir(dir, { recursive: true });
    const key = `${randomUUID()}.${detected.ext}`;
    const profile = await this.prisma.userProfile.findUnique({
      where: { userId },
      select: { avatarKey: true },
    });
    await writeFile(join(dir, key), file.buffer);
    await this.prisma.userProfile.upsert({
      where: { userId },
      update: { avatarKey: key },
      create: { userId, avatarKey: key },
    });
    // Remove the previous avatar file (best-effort, never fatal).
    if (profile?.avatarKey !== null && profile?.avatarKey !== undefined) {
      await rm(join(dir, profile.avatarKey), { force: true }).catch(() => undefined);
    }
    return `/api/v1/users/${userId}/avatar`;
  }

  /** Resolve an avatar to a file on disk (for the serving route).
   * Returns null when the user has no avatar or the key is unsafe. */
  async getAvatarFile(userId: string): Promise<{ path: string; mime: string } | null> {
    const profile = await this.prisma.userProfile.findUnique({
      where: { userId },
      select: { avatarKey: true },
    });
    if (profile?.avatarKey === null || profile?.avatarKey === undefined) return null;
    if (!isSafeAvatarKey(profile.avatarKey)) return null;
    const mime = profile.avatarKey.endsWith('.png')
      ? 'image/png'
      : profile.avatarKey.endsWith('.webp')
        ? 'image/webp'
        : 'image/jpeg';
    return { path: join(this.avatarDir(), profile.avatarKey), mime };
  }

  /** Read an avatar file (used by the serving route's tests). */
  async readAvatarFile(path: string): Promise<Buffer> {
    return readFile(path);
  }
}
