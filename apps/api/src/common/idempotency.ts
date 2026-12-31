import { createHash } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { stableStringify } from './audit.service';

/**
 * Persistent idempotency (Phase 12). Scoped by actor +
 * operation + client key, bounded by expiry. Callers run
 * inside their business transaction: take the advisory lock,
 * replay an identical retry, refuse a conflicting payload
 * under the same key, and store the response atomically with
 * the business write — so concurrent retries on independent
 * connections cannot duplicate bookings, messages,
 * notifications or audit effects.
 */
export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

export function idempotencyRequestHash(payload: unknown): string {
  return createHash('sha256').update(stableStringify(payload)).digest('hex');
}

export function normalizeIdempotencyKey(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  const key = raw.trim();
  if (key === '' || key.length > 128) return null;
  return key;
}

export async function lockIdempotencyKey(
  tx: Prisma.TransactionClient,
  actorId: string,
  operation: string,
  key: string,
): Promise<void> {
  const lockKey = `borrowbox:idempotency:${actorId}:${operation}:${key}`;
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0)) IS NULL AS "locked"`;
}

/** Returns the stored response for an identical retry, null
 * when this key has not completed, and throws 409 when the
 * key was reused with a different payload. */
export async function findIdempotentReplay<T>(
  tx: Prisma.TransactionClient,
  actorId: string,
  operation: string,
  key: string,
  requestHash: string,
): Promise<T | null> {
  const existing = await tx.idempotencyRecord.findUnique({
    where: { actorId_operation_key: { actorId, operation, key } },
  });
  if (existing === null) return null;
  if (existing.expiresAt.getTime() <= Date.now()) {
    await tx.idempotencyRecord.delete({ where: { id: existing.id } });
    return null;
  }
  if (existing.requestHash !== requestHash) {
    throw new ConflictException({
      code: 'IDEMPOTENCY_KEY_CONFLICT',
      message: 'This Idempotency-Key was already used with a different request.',
    });
  }
  return existing.responseJson as T;
}

export async function storeIdempotentResponse(
  tx: Prisma.TransactionClient,
  actorId: string,
  operation: string,
  key: string,
  requestHash: string,
  statusCode: number,
  response: unknown,
): Promise<void> {
  await tx.idempotencyRecord.create({
    data: {
      actorId,
      operation,
      key,
      requestHash,
      statusCode,
      responseJson: response as Prisma.InputJsonValue,
      expiresAt: new Date(Date.now() + IDEMPOTENCY_TTL_MS),
    },
  });
}
