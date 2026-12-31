/**
 * Production bootstrap: a fresh database gets the default
 * categories and exactly one first admin; re-runs are safe and
 * a second admin can never be bootstrapped.
 */
import * as bcrypt from 'bcryptjs';
import type { PrismaClient } from '../../src/generated/prisma/client';
import { bootstrapProduction } from '../../prisma/bootstrap';
import { createTestPrisma, truncateAll } from './db-test-utils';

const ENV = {
  BOOTSTRAP_ADMIN_EMAIL: 'owner@example.com',
  BOOTSTRAP_ADMIN_PASSWORD: 'a-long-bootstrap-password',
  BOOTSTRAP_ADMIN_NAME: 'Owner',
};

describe('Production bootstrap', () => {
  let prisma: PrismaClient;

  beforeAll(() => {
    prisma = createTestPrisma();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await truncateAll(prisma);
  });

  it('creates categories and the first admin on a fresh database', async () => {
    const result = await bootstrapProduction(prisma, ENV);
    expect(result).toEqual({ categories: 8, admin: 'created' });

    const admin = await prisma.user.findUnique({ where: { email: ENV.BOOTSTRAP_ADMIN_EMAIL } });
    expect(admin?.role).toBe('ADMIN');
    expect(admin?.status).toBe('ACTIVE');
    expect(admin?.emailVerifiedAt).not.toBeNull();
    expect(await bcrypt.compare(ENV.BOOTSTRAP_ADMIN_PASSWORD, admin?.passwordHash ?? '')).toBe(
      true,
    );
    expect(await prisma.user.count()).toBe(1);
  });

  it('is idempotent when re-run with the same admin email', async () => {
    await bootstrapProduction(prisma, ENV);
    const again = await bootstrapProduction(prisma, ENV);
    expect(again).toEqual({ categories: 8, admin: 'already-exists' });
    expect(await prisma.user.count()).toBe(1);
    expect(await prisma.category.count()).toBe(8);
  });

  it('refuses a different admin once one exists', async () => {
    await bootstrapProduction(prisma, ENV);
    await expect(
      bootstrapProduction(prisma, { ...ENV, BOOTSTRAP_ADMIN_EMAIL: 'other@example.com' }),
    ).rejects.toThrow(/admin account already exists/);
    expect(await prisma.user.count({ where: { role: 'ADMIN' } })).toBe(1);
  });

  it('promotes an existing user only when the password matches', async () => {
    await prisma.user.create({
      data: {
        email: ENV.BOOTSTRAP_ADMIN_EMAIL,
        passwordHash: await bcrypt.hash(ENV.BOOTSTRAP_ADMIN_PASSWORD, 12),
        displayName: 'Owner',
        role: 'USER',
      },
    });
    const result = await bootstrapProduction(prisma, ENV);
    expect(result.admin).toBe('promoted');
    const user = await prisma.user.findUnique({ where: { email: ENV.BOOTSTRAP_ADMIN_EMAIL } });
    expect(user?.role).toBe('ADMIN');
    expect(user?.emailVerifiedAt).not.toBeNull();
  });

  it('refuses to promote when the password does not match', async () => {
    await prisma.user.create({
      data: {
        email: ENV.BOOTSTRAP_ADMIN_EMAIL,
        passwordHash: await bcrypt.hash('some-other-password-123', 12),
        displayName: 'Owner',
        role: 'USER',
      },
    });
    await expect(bootstrapProduction(prisma, ENV)).rejects.toThrow(/does not match/);
    const user = await prisma.user.findUnique({ where: { email: ENV.BOOTSTRAP_ADMIN_EMAIL } });
    expect(user?.role).toBe('USER');
  });

  it('works when non-admin users already exist', async () => {
    await prisma.user.create({
      data: {
        email: 'member@example.com',
        passwordHash: await bcrypt.hash('member-password-1234', 12),
        displayName: 'Member',
        role: 'USER',
      },
    });
    const result = await bootstrapProduction(prisma, ENV);
    expect(result.admin).toBe('created');
    expect(await prisma.user.count()).toBe(2);
  });

  it('refuses weak passwords and demo addresses', async () => {
    await expect(
      bootstrapProduction(prisma, { ...ENV, BOOTSTRAP_ADMIN_PASSWORD: 'short' }),
    ).rejects.toThrow(/12-128/);
    await expect(
      bootstrapProduction(prisma, { ...ENV, BOOTSTRAP_ADMIN_EMAIL: 'x@borrowbox.local' }),
    ).rejects.toThrow(/demo\/local/);
    expect(await prisma.user.count()).toBe(0);
  });
});
