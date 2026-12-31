/**
 * BorrowBox production bootstrap.
 *
 * A fresh hosted database has no categories and no first admin,
 * and the development seed / make-moderator scripts deliberately
 * refuse to run in production. This is the production-safe path:
 *
 *   BOOTSTRAP_ADMIN_EMAIL=you@example.com \
 *   BOOTSTRAP_ADMIN_PASSWORD='a-long-unique-password' \
 *   BOOTSTRAP_ADMIN_NAME='Your Name' \
 *   npm run bootstrap:production
 *
 * What it does, in one transaction:
 * - Creates the eight default categories if they are missing
 *   (existing categories are left alone apart from restoring the
 *   canonical display name, exactly like the seed).
 * - Creates the first ADMIN account from the environment values,
 *   with a verified email so the account can sign in immediately
 *   and enroll MFA. If an account with that email already exists
 *   as a normal user, it is promoted only when the supplied
 *   password matches that account's password.
 *
 * Safety:
 * - Refuses to create or promote an admin when any admin already
 *   exists (re-running with the same admin email is a no-op
 *   success, so the command is safe to repeat after a partial
 *   deploy; a different email is refused).
 * - Refuses demo/local addresses and weak passwords (same policy
 *   as registration: 12-128 characters, at most 72 UTF-8 bytes).
 * - Never prints the password. Remove BOOTSTRAP_ADMIN_PASSWORD
 *   from the environment after the first successful run.
 * - Serialized with an advisory lock, so two simultaneous runs
 *   cannot both create a first admin.
 */
import * as bcrypt from 'bcryptjs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PrismaClient } from '../src/generated/prisma/client';
import { createPrismaClient } from '../src/database/prisma-client';

export const BOOTSTRAP_CATEGORIES = [
  { name: 'Books', slug: 'books' },
  { name: 'Electronics', slug: 'electronics' },
  { name: 'Tools', slug: 'tools' },
  { name: 'Sports & Outdoors', slug: 'sports-outdoors' },
  { name: 'Home & Kitchen', slug: 'home-kitchen' },
  { name: 'Photography', slug: 'photography' },
  { name: 'Study & Office', slug: 'study-office' },
  { name: 'Other', slug: 'other' },
] as const;

export interface BootstrapEnv {
  BOOTSTRAP_ADMIN_EMAIL?: string;
  BOOTSTRAP_ADMIN_PASSWORD?: string;
  BOOTSTRAP_ADMIN_NAME?: string;
}

export interface BootstrapResult {
  categories: number;
  admin: 'created' | 'promoted' | 'already-exists';
}

function refuse(message: string): never {
  throw new Error(`Refusing to bootstrap: ${message}`);
}

function validateEnv(env: BootstrapEnv): { email: string; password: string; name: string } {
  const email = env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase() ?? '';
  const password = env.BOOTSTRAP_ADMIN_PASSWORD ?? '';
  const name = env.BOOTSTRAP_ADMIN_NAME?.trim() || 'Admin';
  if (email === '') refuse('BOOTSTRAP_ADMIN_EMAIL is not set.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    refuse('BOOTSTRAP_ADMIN_EMAIL is not a valid email address.');
  }
  if (email.endsWith('.local')) {
    refuse('BOOTSTRAP_ADMIN_EMAIL must not be a demo/local address.');
  }
  if (password.length < 12 || password.length > 128) {
    refuse('BOOTSTRAP_ADMIN_PASSWORD must be 12-128 characters.');
  }
  if (Buffer.byteLength(password, 'utf8') > 72) {
    refuse('BOOTSTRAP_ADMIN_PASSWORD must be at most 72 UTF-8 bytes.');
  }
  if (name.length < 2 || name.length > 50) {
    refuse('BOOTSTRAP_ADMIN_NAME must be 2-50 characters.');
  }
  return { email, password, name };
}

/**
 * Runs the bootstrap against an already-connected client.
 * Exported for tests; the CLI below is the production entry point.
 */
export async function bootstrapProduction(
  prisma: PrismaClient,
  env: BootstrapEnv,
): Promise<BootstrapResult> {
  const { email, password, name } = validateEnv(env);
  const passwordHash = await bcrypt.hash(password, 12);

  return prisma.$transaction(async (tx) => {
    // One bootstrap at a time, across processes.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('borrowbox-production-bootstrap'))`;

    for (const category of BOOTSTRAP_CATEGORIES) {
      await tx.category.upsert({
        where: { slug: category.slug },
        update: { name: category.name },
        create: { name: category.name, slug: category.slug },
      });
    }
    const categories = await tx.category.count();

    const existingAdmin = await tx.user.findFirst({
      where: { role: 'ADMIN', deletedAt: null },
      select: { email: true },
    });
    if (existingAdmin !== null) {
      if (existingAdmin.email.toLowerCase() === email) {
        return { categories, admin: 'already-exists' as const };
      }
      refuse('an admin account already exists; manage admins from inside the app.');
    }

    const existingUser = await tx.user.findUnique({ where: { email } });
    if (existingUser !== null) {
      if (existingUser.deletedAt !== null) {
        refuse('an account with BOOTSTRAP_ADMIN_EMAIL exists but is deleted.');
      }
      const matches = await bcrypt.compare(password, existingUser.passwordHash);
      if (!matches) {
        refuse(
          'an account with BOOTSTRAP_ADMIN_EMAIL already exists and the ' +
            'supplied password does not match it.',
        );
      }
      await tx.user.update({
        where: { id: existingUser.id },
        data: {
          role: 'ADMIN',
          status: 'ACTIVE',
          emailVerifiedAt: existingUser.emailVerifiedAt ?? new Date(),
        },
      });
      return { categories, admin: 'promoted' as const };
    }

    await tx.user.create({
      data: {
        email,
        passwordHash,
        displayName: name,
        role: 'ADMIN',
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
        profile: { create: {} },
      },
    });
    return { categories, admin: 'created' as const };
  });
}

/** Loads the monorepo root .env for keys not already set (same as the seed). */
function loadRootEnv(): void {
  const envPath = join(__dirname, '..', '..', '..', '.env');
  let content: string;
  try {
    content = readFileSync(envPath, 'utf8');
  } catch {
    return;
  }
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

async function main(): Promise<void> {
  loadRootEnv();
  const databaseUrl = process.env.DATABASE_URL;
  if (databaseUrl === undefined || databaseUrl.trim() === '') {
    console.error('Refusing to bootstrap: DATABASE_URL is not set.');
    process.exitCode = 1;
    return;
  }
  const prisma = createPrismaClient(databaseUrl);
  try {
    const result = await bootstrapProduction(prisma, process.env);
    console.log(`Categories ready: ${result.categories}.`);
    if (result.admin === 'created') console.log('First admin account created.');
    if (result.admin === 'promoted') console.log('Existing account promoted to admin.');
    if (result.admin === 'already-exists') {
      console.log('Admin account already exists. Nothing changed.');
    }
    console.log('Next: sign in, enroll MFA, then remove BOOTSTRAP_ADMIN_PASSWORD.');
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Bootstrap failed.');
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  void main();
}
