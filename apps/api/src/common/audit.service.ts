import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { Prisma, TargetType } from '../generated/prisma/client';
import { PrismaService } from '../database/prisma.service';

export interface AuditEntryInput {
  actorId: string | null;
  action: string;
  targetType: TargetType;
  targetId: string;
  metadata?: Record<string, unknown>;
  requestId?: string | null;
}

/** Canonical string hashed into the chain. Field order is
 * fixed; metadata is stable-stringified with sorted keys. */
export function auditEntryHash(
  prevHash: string | null,
  entry: {
    actorId: string | null;
    action: string;
    targetType: string;
    targetId: string;
    metadataJson: unknown;
    requestId: string | null;
    createdAt: Date;
  },
): string {
  const canonical = [
    prevHash ?? 'GENESIS',
    entry.actorId ?? '',
    entry.action,
    entry.targetType,
    entry.targetId,
    stableStringify(entry.metadataJson ?? null),
    entry.requestId ?? '',
    entry.createdAt.toISOString(),
  ].join('|');
  return createHash('sha256').update(canonical).digest('hex');
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
}

export interface AuditChainVerification {
  total: number;
  chained: number;
  legacyUnchained: number;
  valid: boolean;
  firstBrokenId: string | null;
  headHash: string | null;
}

/**
 * Tamper-evident audit trail (S4). Every append takes a
 * transaction advisory lock so the hash chain has one writer
 * order, links to the previous entry hash, and stores its own
 * hash. Verification recomputes the chain; a modified, missing
 * or reordered chained record breaks it. Legacy rows written
 * before the chain (null hashes) form an unchained prefix and
 * are reported as such, never silently treated as verified.
 */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async append(tx: Prisma.TransactionClient, input: AuditEntryInput): Promise<void> {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended('borrowbox:audit-chain', 0)) IS NULL AS "locked"`;
    const previous = await tx.auditLog.findFirst({
      where: { entryHash: { not: null } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { entryHash: true, createdAt: true },
    });
    // Strictly increasing timestamps keep chain order identical
    // to (createdAt, id) order even within the same millisecond.
    const now = new Date();
    const createdAt =
      previous !== null && now.getTime() <= previous.createdAt.getTime()
        ? new Date(previous.createdAt.getTime() + 1)
        : now;
    const metadataJson = (input.metadata ?? null) as Prisma.InputJsonValue | null;
    const entryHash = auditEntryHash(previous?.entryHash ?? null, {
      actorId: input.actorId,
      action: input.action,
      targetType: input.targetType,
      targetId: input.targetId,
      metadataJson,
      requestId: input.requestId ?? null,
      createdAt,
    });
    await tx.auditLog.create({
      data: {
        actorId: input.actorId,
        action: input.action,
        targetType: input.targetType,
        targetId: input.targetId,
        metadataJson: metadataJson ?? undefined,
        prevHash: previous?.entryHash ?? null,
        entryHash,
        requestId: input.requestId ?? null,
        createdAt,
      },
    });
  }

  async verifyChain(): Promise<AuditChainVerification> {
    const rows = await this.prisma.auditLog.findMany({
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    let prevHash: string | null = null;
    let chained = 0;
    let legacyUnchained = 0;
    let firstBrokenId: string | null = null;
    for (const row of rows) {
      if (row.entryHash === null) {
        // Legacy boundary: unchained rows are only the prefix
        // before the first chained row. A null hash after the
        // chain starts is a break, not legacy.
        if (chained > 0) {
          firstBrokenId = row.id;
          break;
        }
        legacyUnchained += 1;
        continue;
      }
      chained += 1;
      const expected = auditEntryHash(prevHash, {
        actorId: row.actorId,
        action: row.action,
        targetType: row.targetType,
        targetId: row.targetId,
        metadataJson: row.metadataJson,
        requestId: row.requestId,
        createdAt: row.createdAt,
      });
      if (row.prevHash !== prevHash || row.entryHash !== expected) {
        firstBrokenId = row.id;
        break;
      }
      prevHash = row.entryHash;
    }
    return {
      total: rows.length,
      chained,
      legacyUnchained,
      valid: firstBrokenId === null,
      firstBrokenId,
      headHash: prevHash,
    };
  }
}
