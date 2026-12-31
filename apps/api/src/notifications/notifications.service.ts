import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma, type NotificationType, type TargetType } from '../generated/prisma/client';
import { PrismaService } from '../database/prisma.service';
import { MailService } from '../mail/mail.service';

export interface CreateNotificationInput {
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  targetType: TargetType;
  targetId: string;
}

export interface ListNotificationsInput {
  page: number;
  limit: number;
  unreadOnly: boolean;
}

export interface NotificationResponse {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  targetType: TargetType;
  targetId: string;
  readAt: string | null;
  createdAt: string;
}

const NOT_FOUND = { code: 'NOT_FOUND', message: 'Notification not found.' };

function toResponse(row: {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  targetType: TargetType;
  targetId: string;
  readAt: Date | null;
  createdAt: Date;
}): NotificationResponse {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    targetType: row.targetType,
    targetId: row.targetId,
    readAt: row.readAt === null ? null : row.readAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * In-app notifications (blueprint §5.6, §15).
 *
 * Notifications are persisted in the database and created in the
 * same transaction as the business event that causes them, so a
 * booking transition and its notification can never disagree.
 * Email and WebSocket delivery are explicitly out of scope for the
 * MVP: this service is the seam a provider adapter would attach
 * to later. Reading never marks anything read — that needs an
 * explicit mark-read call (blueprint §15).
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
  ) {}

  /** Create one notification inside an existing transaction. */
  async createInTransaction(
    tx: Prisma.TransactionClient,
    input: CreateNotificationInput,
  ): Promise<NotificationResponse> {
    const created = await tx.notification.create({
      data: {
        userId: input.userId,
        type: input.type,
        title: input.title,
        body: input.body,
        targetType: input.targetType,
        targetId: input.targetId,
      },
    });
    const response = toResponse(created);
    // Opt-in email copy (Phase 12): delivered after the
    // business transaction commits, deduplicated by
    // emailSentAt, retried by the scheduler on failure.
    const timer = setTimeout(() => {
      void this.deliverEmail(created.id).catch((error: unknown) =>
        this.logger.error('Notification email delivery failed.', error),
      );
    }, 300);
    timer.unref();
    return response;
  }

  /** Send the email copy of one notification when the member
   * opted in. Mandatory account notices are sent separately by
   * the auth flows and never depend on this preference. */
  async deliverEmail(notificationId: string): Promise<boolean> {
    try {
      const notification = await this.prisma.notification.findUnique({
        where: { id: notificationId },
      });
      if (notification === null || notification.emailSentAt !== null) return false;
      // Recipient may have been removed after queueing: fetch
      // separately so a vanished user is a safe no-op, never an
      // inconsistent-relation crash in background work.
      const user = await this.prisma.user.findUnique({
        where: { id: notification.userId },
        select: { email: true, displayName: true, deletedAt: true },
      });
      if (user === null || user.deletedAt !== null) return false;
      const preference = await this.prisma.notificationPreference.findUnique({
        where: { userId: notification.userId },
      });
      if (preference === null || !preference.emailEnabled) return false;
      if (notification.type === 'MESSAGE_RECEIVED' && !preference.messageEmails) return false;
      if (notification.type !== 'MESSAGE_RECEIVED' && !preference.bookingEmails) return false;
      // Temporary claim, separate from successful delivery;
      // stale claims (>5 min, interrupted worker) are recovered.
      const staleBefore = new Date(Date.now() - 5 * 60 * 1000);
      const claimed = await this.prisma.notification.updateMany({
        where: {
          id: notificationId,
          emailSentAt: null,
          emailAttempts: { lt: 3 },
          OR: [{ emailClaimedAt: null }, { emailClaimedAt: { lt: staleBefore } }],
        },
        data: { emailClaimedAt: new Date(), emailAttempts: { increment: 1 } },
      });
      if (claimed.count !== 1) return false;
      try {
        await this.mail.sendEmail({
          to: user.email,
          subject: notification.title,
          text: `Hi ${user.displayName},\n\n${notification.body}\n\nOpen BorrowBox to see the details. You can turn these emails off in your profile.`,
        });
      } catch {
        await this.prisma.notification
          .updateMany({ where: { id: notificationId }, data: { emailClaimedAt: null } })
          .catch(() => undefined);
        return false;
      }
      await this.prisma.notification.updateMany({
        where: { id: notificationId },
        data: { emailSentAt: new Date(), emailClaimedAt: null },
      });
      return true;
    } catch (error) {
      this.logger.error('Notification email delivery failed.', error);
      return false;
    }
  }

  /** Retry unsent opted-in notification emails (bounded). */
  async deliverPendingEmails(limit = 50): Promise<{ sent: number }> {
    // Eligible rows only: opted-out history must not consume
    // the batch ahead of deliverable mail.
    const staleBefore = new Date(Date.now() - 5 * 60 * 1000);
    const pending = await this.prisma.notification.findMany({
      where: {
        emailSentAt: null,
        emailAttempts: { lt: 3 },
        user: { deletedAt: null },
        AND: [
          { OR: [{ emailClaimedAt: null }, { emailClaimedAt: { lt: staleBefore } }] },
          {
            OR: [
              {
                type: 'MESSAGE_RECEIVED',
                user: { notificationPreference: { emailEnabled: true, messageEmails: true } },
              },
              {
                type: { not: 'MESSAGE_RECEIVED' },
                user: { notificationPreference: { emailEnabled: true, bookingEmails: true } },
              },
            ],
          },
        ],
      },
      orderBy: { createdAt: 'asc' },
      take: limit,
      select: { id: true },
    });
    let sent = 0;
    for (const row of pending) {
      if (await this.deliverEmail(row.id)) sent += 1;
    }
    return { sent };
  }

  /** Bounded cleanup of expired idempotency records. */
  async cleanupExpiredIdempotency(limit = 500): Promise<number> {
    const expired = await this.prisma.idempotencyRecord.findMany({
      where: { expiresAt: { lt: new Date() } },
      take: limit,
      select: { id: true },
    });
    if (expired.length === 0) return 0;
    const result = await this.prisma.idempotencyRecord.deleteMany({
      where: { id: { in: expired.map((row) => row.id) } },
    });
    return result.count;
  }

  async listForUser(
    userId: string,
    input: ListNotificationsInput,
  ): Promise<{
    notifications: NotificationResponse[];
    unreadCount: number;
    total: number;
    page: number;
    limit: number;
  }> {
    const where: Prisma.NotificationWhereInput =
      input.unreadOnly === true ? { userId, readAt: null } : { userId };
    const [rows, unreadCount, total] = await this.prisma.$transaction([
      this.prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (input.page - 1) * input.limit,
        take: input.limit,
      }),
      this.prisma.notification.count({ where: { userId, readAt: null } }),
      this.prisma.notification.count({ where }),
    ]);
    return {
      notifications: rows.map((row) => toResponse(row)),
      unreadCount,
      total,
      page: input.page,
      limit: input.limit,
    };
  }

  /** Mark one of the caller's own notifications read. Another
   * user's notification is 404 — its existence is not leaked. */
  async markRead(userId: string, id: string): Promise<NotificationResponse> {
    const existing = await this.prisma.notification.findUnique({ where: { id } });
    if (existing === null || existing.userId !== userId) {
      throw new NotFoundException(NOT_FOUND);
    }
    const updated = await this.prisma.notification.update({
      where: { id },
      data: { readAt: existing.readAt ?? new Date() },
    });
    return toResponse(updated);
  }

  /** Mark all of the caller's unread notifications read. Returns
   * how many were marked. Explicit action only — opening the
   * notifications page never calls this. */
  async markAllRead(userId: string): Promise<{ marked: number }> {
    const result = await this.prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });
    return { marked: result.count };
  }

  /**
   * Send pickup reminders for bookings whose pickup window opens
   * within the next 24 hours (APPROVED or READY_FOR_PICKUP).
   * Safe to run twice: an existing PICKUP_REMINDER for the same
   * borrower and booking is skipped, and the partial unique index
   * on notifications makes a duplicate impossible even if two
   * sweeps race (the loser gets P2002, which is caught here).
   */
  async sendPickupReminders(now: Date = new Date()): Promise<{ sent: number; skipped: number }> {
    const windowEnd = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    const bookings = await this.prisma.booking.findMany({
      where: {
        status: { in: ['APPROVED', 'READY_FOR_PICKUP'] },
        startAt: { gt: now, lte: windowEnd },
      },
      select: { id: true, borrowerId: true, startAt: true, listing: { select: { title: true } } },
    });
    let sent = 0;
    let skipped = 0;
    for (const booking of bookings) {
      const existing = await this.prisma.notification.findFirst({
        where: {
          userId: booking.borrowerId,
          type: 'PICKUP_REMINDER',
          targetType: 'BOOKING',
          targetId: booking.id,
        },
        select: { id: true },
      });
      if (existing !== null) {
        skipped += 1;
        continue;
      }
      try {
        await this.prisma.notification.create({
          data: {
            userId: booking.borrowerId,
            type: 'PICKUP_REMINDER',
            title: 'Pickup reminder',
            body: `Your pickup of ${booking.listing.title} starts on ${booking.startAt.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}.`,
            targetType: 'BOOKING',
            targetId: booking.id,
          },
        });
        sent += 1;
      } catch (error) {
        // Lost a race with another sweep: the partial unique index
        // rejected the duplicate. That is the intended outcome.
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          skipped += 1;
          continue;
        }
        throw error;
      }
    }
    if (sent > 0) {
      this.logger.log(`Sent ${sent} pickup reminder(s).`);
    }
    return { sent, skipped };
  }
}
