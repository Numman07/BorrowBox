import type { Prisma } from '../generated/prisma/client';

/**
 * Deterministic transaction lock for one unordered pair of
 * members (independent review, 14 Dec 2026).
 *
 * Block/unblock, the final booking-request eligibility decision
 * and sending a booking message must serialize against each
 * other for the same two people. A missing user_blocks row
 * cannot be row-locked, and locking the two user rows would
 * invite deadlocks with unrelated account writes, so the pair
 * takes a dedicated PostgreSQL advisory transaction lock
 * instead. The key is order-independent, the lock is released
 * automatically at commit/rollback, and transactions stay short.
 *
 * Lock ordering: booking requests take the listing row lock
 * first and this pair lock second (so a block can still commit
 * while a request queues on the listing, and the queued request
 * then re-reads the block). Block/unblock and messaging take
 * only this lock. No path takes the pair lock and then a
 * listing lock, so the order cannot cycle.
 */
export function userPairLockKey(firstUserId: string, secondUserId: string): string {
  const [first, second] = [firstUserId, secondUserId].sort();
  return `borrowbox:user-pair:${first}:${second}`;
}

export async function lockUserPair(
  tx: Prisma.TransactionClient,
  firstUserId: string,
  secondUserId: string,
): Promise<void> {
  const key = userPairLockKey(firstUserId, secondUserId);
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0)) IS NULL AS "locked"`;
}
