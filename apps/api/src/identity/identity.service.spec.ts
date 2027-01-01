import { ConflictException, ForbiddenException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.validation';
import type { PrismaService } from '../database/prisma.service';
import type { AuditService } from '../common/audit.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { StorageService } from '../storage/storage.service';
import { IdentityService } from './identity.service';

/**
 * Identity (NID) verification rules: email first, no resubmit
 * once approved, only PENDING can be decided, rejection needs
 * a reason, and every admin photo view is audit-logged.
 */

interface RecordRow {
  id: string;
  userId: string;
  status: string;
  frontImageKey: string;
  backImageKey: string | null;
  submittedAt: Date;
  reviewedAt: Date | null;
  reviewedById: string | null;
  rejectionReason: string | null;
}

function makeService(overrides: {
  user?: Record<string, unknown> | null;
  record?: RecordRow | null;
}) {
  const record = overrides.record ?? null;
  const auditAppend = jest.fn().mockResolvedValue(undefined);
  const notify = jest.fn().mockResolvedValue(undefined);
  const tx = {
    identityVerification: {
      findUnique: jest.fn().mockResolvedValue(record),
      update: jest
        .fn()
        .mockImplementation(({ data }: { data: Record<string, unknown> }) =>
          Promise.resolve({ ...record, ...data }),
        ),
      upsert: jest.fn().mockResolvedValue(record),
    },
  };
  const prisma = {
    user: {
      findUnique: jest
        .fn()
        .mockResolvedValue(
          overrides.user === undefined
            ? { status: 'ACTIVE', emailVerifiedAt: new Date(), deletedAt: null }
            : overrides.user,
        ),
    },
    identityVerification: {
      findUnique: jest.fn().mockResolvedValue(record),
    },
    $transaction: jest.fn().mockImplementation((fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
  } as unknown as PrismaService;
  const config = {
    get: () => 5 * 1024 * 1024,
  } as unknown as ConfigService<Env, true>;
  const storage = {
    saveIdentityImage: jest
      .fn()
      .mockResolvedValue('identity/00000000-0000-4000-8000-000000000001.jpg'),
    deleteIdentityImage: jest.fn().mockResolvedValue(undefined),
    resolveIdentity: jest.fn().mockReturnValue({ path: 'identity/x.jpg', mime: 'image/jpeg' }),
    readImageFile: jest.fn().mockResolvedValue(Buffer.from([1])),
  } as unknown as StorageService;
  const audit = { append: auditAppend } as unknown as AuditService;
  const notifications = {
    createInTransaction: notify,
  } as unknown as NotificationsService;
  return {
    service: new IdentityService(prisma, config, storage, audit, notifications),
    auditAppend,
    notify,
    tx,
  };
}

const pending: RecordRow = {
  id: '00000000-0000-4000-8000-000000000010',
  userId: '00000000-0000-4000-8000-000000000011',
  status: 'PENDING',
  frontImageKey: 'identity/00000000-0000-4000-8000-000000000001.jpg',
  backImageKey: null,
  submittedAt: new Date(),
  reviewedAt: null,
  reviewedById: null,
  rejectionReason: null,
};

describe('IdentityService', () => {
  it('reports NOT_SUBMITTED when there is no record', async () => {
    const { service } = makeService({});
    await expect(service.getMyStatus('u1')).resolves.toMatchObject({ status: 'NOT_SUBMITTED' });
    await expect(service.isIdVerified('u1')).resolves.toBe(false);
  });

  it('refuses submission before email verification', async () => {
    const { service } = makeService({
      user: { status: 'ACTIVE', emailVerifiedAt: null, deletedAt: null },
    });
    await expect(
      service.submit('u1', { buffer: Buffer.from([0xff, 0xd8, 0xff]), size: 3 }, undefined),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses resubmission once approved', async () => {
    const { service } = makeService({ record: { ...pending, status: 'APPROVED' } });
    await expect(
      service.submit('u1', { buffer: Buffer.from([0xff, 0xd8, 0xff]), size: 3 }, undefined),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('approves a pending record, audits and notifies', async () => {
    const { service, auditAppend, notify } = makeService({ record: pending });
    await expect(service.review('admin-1', pending.id, 'APPROVED', undefined)).resolves.toEqual({
      id: pending.id,
      status: 'APPROVED',
    });
    expect(auditAppend).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'IDENTITY_APPROVED', actorId: 'admin-1' }),
    );
    expect(notify).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ type: 'IDENTITY_VERIFICATION_UPDATED' }),
    );
  });

  it('rejection without a reason is refused', async () => {
    const { service } = makeService({ record: pending });
    await expect(service.review('admin-1', pending.id, 'REJECTED', '  ')).rejects.toThrow(
      'Give a short reason',
    );
  });

  it('an already-reviewed record cannot be decided again', async () => {
    const { service } = makeService({ record: { ...pending, status: 'APPROVED' } });
    await expect(
      service.review('admin-1', pending.id, 'REJECTED', 'blurry'),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('every admin photo view is audit-logged', async () => {
    const { service, auditAppend } = makeService({ record: pending });
    await expect(service.getImageForAdmin('admin-1', pending.id, 'front')).resolves.toEqual({
      path: 'identity/x.jpg',
      mime: 'image/jpeg',
    });
    expect(auditAppend).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'IDENTITY_IMAGE_VIEWED', actorId: 'admin-1' }),
    );
  });

  it('missing back photo resolves to null', async () => {
    const { service } = makeService({ record: pending });
    await expect(service.getImageForAdmin('admin-1', pending.id, 'back')).resolves.toBeNull();
  });
});
