#!/usr/bin/env node
/**
 * Promote an existing local user to MODERATOR or ADMIN.
 *
 *   node scripts/make-moderator.mjs <email> [MODERATOR|ADMIN]
 *
 * Dev-only helper for exercising the admin flows (Phase 8).
 * The seed never creates staff users, and the API deliberately
 * has no self-promotion endpoint, so this script is the way to
 * make a first moderator on a local database.
 *
 * Guards mirror the seed (apps/api/prisma/seed.ts): it refuses
 * to run in production, against a non-local database, or against
 * any database other than borrowbox / borrowbox_test. Never
 * point it at a real database.
 */
import { PrismaClient } from '@prisma/client';
import dotenv from 'dotenv';

dotenv.config({ path: '.env' });

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

function refuse(message) {
  throw new Error(`Refusing to make moderator: ${message}`);
}

function guardDatabase() {
  if (process.env.NODE_ENV === 'production') {
    refuse('NODE_ENV=production.');
  }
  if (process.env.NODE_ENV !== 'development' && process.env.NODE_ENV !== 'test') {
    refuse(
      `NODE_ENV must be "development" or "test" ` +
        `(got ${JSON.stringify(process.env.NODE_ENV ?? null)}).`,
    );
  }
  const databaseUrl = process.env.DATABASE_URL;
  if (databaseUrl === undefined || databaseUrl.trim() === '') {
    refuse('DATABASE_URL is not set.');
  }
  let target;
  try {
    target = new URL(databaseUrl);
  } catch {
    refuse('DATABASE_URL is not a valid URL.');
  }
  if (!LOCAL_HOSTS.has(target.hostname.toLowerCase())) {
    refuse('DATABASE_URL must point at a local database.');
  }
  const targetDatabase = target.pathname.replace(/^\//, '');
  if (targetDatabase !== 'borrowbox' && targetDatabase !== 'borrowbox_test') {
    refuse(
      `DATABASE_URL must name the borrowbox or borrowbox_test database ` +
        `(got "${targetDatabase}").`,
    );
  }
}

async function main() {
  const [email, roleArg] = process.argv.slice(2);
  if (email === undefined || email.trim() === '') {
    console.error('Usage: node scripts/make-moderator.mjs <email> [MODERATOR|ADMIN]');
    process.exitCode = 2;
    return;
  }
  const role = roleArg === undefined ? 'MODERATOR' : roleArg.toUpperCase();
  if (role !== 'MODERATOR' && role !== 'ADMIN') {
    console.error('Role must be MODERATOR or ADMIN.');
    process.exitCode = 2;
    return;
  }
  guardDatabase();

  const prisma = new PrismaClient();
  try {
    const user = await prisma.user.findUnique({ where: { email: email.trim() } });
    if (user === null) {
      console.error(`No user with email ${email.trim()}. Register first, then run this again.`);
      process.exitCode = 1;
      return;
    }
    if (user.role === role) {
      console.log(`${user.email} is already ${role}. Nothing changed.`);
      return;
    }
    const updated = await prisma.user.update({
      where: { id: user.id },
      data: { role },
    });
    console.log(`${updated.email} is now ${updated.role}.`);
    console.log('Note: an already-logged-in session picks the new role up on its next request.');
  } finally {
    await prisma.$disconnect();
  }
}

await main();
