import {
  BadRequestException,
  ForbiddenException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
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
import { toListingSummary, type ListingSummaryResponse } from '../listings/listing-serializers';
import { lockUserPair } from '../common/user-pair-lock';

import {
  declaredMatchesDetected,
  detectImageType,
  type UploadedImageFile,
} from '../storage/image-validation';
import { StorageService } from '../storage/storage.service';
import {
  InvalidImageError,
  processListingImage,
  type ProcessedImage,
} from '../storage/image-processing';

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
    private readonly storage: StorageService,
  ) {}

  private async idVerified(userId: string): Promise<boolean> {
    const identity = await this.prisma.identityVerification.findUnique({
      where: { userId },
      select: { status: true },
    });
    return identity?.status === 'APPROVED';
  }

  async getPrivateProfile(userId: string): Promise<PrivateUserResponse> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (user === null) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'User not found.' });
    }
    const profile = await this.prisma.userProfile.findUnique({ where: { userId } });
    return toPrivateUser(user, profile, await this.idVerified(userId));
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
    return toPrivateUser(user, profile, await this.idVerified(userId));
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
    return {
      user: toPrivateUser(updated, profile, await this.idVerified(user.id)),
      session: rotated,
    };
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

  /**
   * A member's public listings (blueprint §7.2): PUBLISHED,
   * not deleted, same summary shape as search. Null when the
   * account itself is not public, so the route answers the
   * same 404 as the profile.
   */
  async listPublicListings(
    userId: string,
    page: number,
    limit: number,
  ): Promise<{
    items: ListingSummaryResponse[];
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  } | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { status: true },
    });
    if (user === null || user.status === 'SUSPENDED' || user.status === 'DELETION_PENDING') {
      return null;
    }
    const where = { ownerId: userId, status: 'PUBLISHED' as const, deletedAt: null };
    const [rows, total] = await Promise.all([
      this.prisma.listing.findMany({
        where,
        include: {
          category: true,
          owner: {
            include: { profile: true, identityVerification: { select: { status: true } } },
          },
          images: true,
        },
        orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.listing.count({ where }),
    ]);
    return {
      items: rows.map(toListingSummary),
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  /**
   * Block another member (blueprint §24). Idempotent: blocking
   * twice keeps one row. Staff accounts cannot be blocked —
   * reports are the route for staff conduct — and nobody can
   * block themselves.
   */
  async blockUser(userId: string, targetId: string): Promise<{ userId: string; blocked: boolean }> {
    if (userId === targetId) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'You cannot block yourself.',
      });
    }
    // Serialize with booking requests and messages for this
    // pair (see user-pair-lock.ts): whichever operation takes
    // the pair lock first wins, and the other re-reads the
    // block state afterwards. The target is revalidated inside
    // the lock so a role/status change cannot slip past.
    await this.prisma.$transaction(async (tx) => {
      await lockUserPair(tx, userId, targetId);
      const target = await tx.user.findUnique({
        where: { id: targetId },
        select: { role: true, status: true },
      });
      if (target === null || target.status === 'DELETION_PENDING') {
        throw new NotFoundException({ code: 'NOT_FOUND', message: 'User not found.' });
      }
      if (target.role !== 'USER') {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Staff accounts cannot be blocked. Please report the account instead.',
        });
      }
      await tx.userBlock.upsert({
        where: { blockerId_blockedId: { blockerId: userId, blockedId: targetId } },
        update: {},
        create: { blockerId: userId, blockedId: targetId },
      });
    });
    return { userId: targetId, blocked: true };
  }

  async unblockUser(
    userId: string,
    targetId: string,
  ): Promise<{ userId: string; blocked: boolean }> {
    await this.prisma.$transaction(async (tx) => {
      await lockUserPair(tx, userId, targetId);
      await tx.userBlock.deleteMany({
        where: { blockerId: userId, blockedId: targetId },
      });
    });
    return { userId: targetId, blocked: false };
  }

  async listBlockedUsers(
    userId: string,
  ): Promise<{ items: { id: string; displayName: string; blockedAt: string }[] }> {
    const rows = await this.prisma.userBlock.findMany({
      where: { blockerId: userId },
      include: { blocked: { select: { displayName: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return {
      items: rows.map((row) => ({
        id: row.blockedId,
        displayName: row.blocked.displayName,
        blockedAt: row.createdAt.toISOString(),
      })),
    };
  }

  async getPublicProfile(userId: string): Promise<PublicUserResponse | null> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (user === null) return null;
    // Suspended and deletion-pending accounts are not public.
    if (user.status === 'SUSPENDED' || user.status === 'DELETION_PENDING') return null;
    const profile = await this.prisma.userProfile.findUnique({ where: { userId } });
    return toPublicUser(user, profile, await this.idVerified(userId));
  }

  /** Validate an uploaded avatar and store it under a random
   * name (blueprint §12.4). Returns the public avatar URL. The
   * previous avatar file is removed best-effort.
   *
   * Correction (review C): the avatar used to store the original
   * bytes, keeping the test EXIF. It now runs through the same
   * safe decode/re-encode path as listing and evidence photos,
   * which strips EXIF/GPS, enforces decode and dimension bounds,
   * and checks the declared MIME/extension against the detected
   * signature. A failed database write discards the new file
   * instead of leaving it orphaned. */
  async uploadAvatar(userId: string, file: UploadedImageFile): Promise<string> {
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
    if (!declaredMatchesDetected(file, detected)) {
      throw new BadRequestException({
        code: 'INVALID_IMAGE',
        message: 'The file type does not match its contents.',
      });
    }
    let processed: ProcessedImage;
    try {
      processed = await processListingImage(file.buffer, detected);
    } catch (error) {
      if (error instanceof InvalidImageError) {
        throw new BadRequestException({ code: 'INVALID_IMAGE', message: error.message });
      }
      throw error;
    }
    const profile = await this.prisma.userProfile.findUnique({
      where: { userId },
      select: { avatarKey: true },
    });
    const key = await this.storage.saveAvatarImage(processed);
    try {
      await this.prisma.userProfile.upsert({
        where: { userId },
        update: { avatarKey: key },
        create: { userId, avatarKey: key },
      });
    } catch (error) {
      // Discard the failed write: the new file must not linger
      // without a row pointing at it.
      await this.storage.deleteAvatarImage(key).catch(() => undefined);
      throw error;
    }
    // Remove the previous avatar file (best-effort, never fatal).
    if (profile?.avatarKey !== null && profile?.avatarKey !== undefined) {
      await this.storage.deleteAvatarImage(profile.avatarKey).catch(() => undefined);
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
    return this.storage.resolveAvatar(profile.avatarKey);
  }

  /** Read an avatar file (used by the serving route's tests). */
  async readAvatarFile(path: string): Promise<Buffer> {
    return this.storage.readImageFile(path);
  }
}
