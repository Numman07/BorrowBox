import {
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma, UserRole } from '../generated/prisma/client';
import { RateLimitStore } from '../auth/rate-limit.store';
import { PrismaService } from '../database/prisma.service';
import { lockUserPair } from '../common/user-pair-lock';
import { NotificationsService } from '../notifications/notifications.service';
import {
  findIdempotentReplay,
  idempotencyRequestHash,
  lockIdempotencyKey,
  storeIdempotentResponse,
} from '../common/idempotency';

export interface MessageResponse {
  id: string;
  conversationId: string;
  senderId: string;
  senderDisplayName: string;
  body: string;
  readAt: string | null;
  createdAt: string;
}

export interface ConversationResponse {
  conversationId: string | null;
  messages: MessageResponse[];
  /** Older messages exist beyond this page (load them with `before`). */
  hasMore: boolean;
  /** Oldest / newest message id on this page (cursors). */
  oldestId: string | null;
  newestId: string | null;
}

const NOT_FOUND = { code: 'NOT_FOUND', message: 'Booking not found.' };

/** At most 20 messages per user in a 5-minute window. */
const MESSAGE_RATE_LIMIT = { max: 20, windowMs: 5 * 60 * 1000 };

/** Thread page size (correction E): default 50, max 100. */
const MESSAGE_PAGE_LIMIT = 50;
const MESSAGE_MAX_LIMIT = 100;

function toMessageResponse(row: {
  id: string;
  conversationId: string;
  senderId: string;
  sender: { displayName: string };
  body: string;
  readAt: Date | null;
  createdAt: Date;
}): MessageResponse {
  return {
    id: row.id,
    conversationId: row.conversationId,
    senderId: row.senderId,
    senderDisplayName: row.sender.displayName,
    body: row.body,
    readAt: row.readAt === null ? null : row.readAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Booking-scoped conversations (blueprint §5.6).
 *
 * Only the two booking participants can send. Participants and
 * authorized moderators/admins can read (the admin UI for
 * moderation reads lands in Phase 8; this is the service-level
 * gate it will use). A stranger gets 404, never a leak that the
 * booking or conversation exists. Reading never marks anything
 * read — that needs an explicit mark-read call.
 */
@Injectable()
export class MessagesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rateLimit: RateLimitStore,
    private readonly notifications: NotificationsService,
  ) {}

  private async loadBookingForReader(
    userId: string,
    role: UserRole,
    bookingId: string,
  ): Promise<{ id: string; ownerId: string; borrowerId: string }> {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      select: { id: true, ownerId: true, borrowerId: true },
    });
    if (booking === null) throw new NotFoundException(NOT_FOUND);
    const isParticipant = booking.ownerId === userId || booking.borrowerId === userId;
    const isModerator = role === 'MODERATOR' || role === 'ADMIN';
    if (!isParticipant && !isModerator) throw new NotFoundException(NOT_FOUND);
    return booking;
  }

  private async requireActiveUser(userId: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { status: true, emailVerifiedAt: true },
    });
    if (user !== null && user.emailVerifiedAt === null) {
      throw new ForbiddenException({
        code: 'EMAIL_NOT_VERIFIED',
        message: 'Verify your email address before sending messages.',
      });
    }
    if (user === null || user.status !== 'ACTIVE') {
      throw new ConflictException({
        code: 'ACCOUNT_NOT_ACTIVE',
        message: 'Your account is not active, so you cannot do that.',
      });
    }
  }

  /**
   * Read a thread page (correction E, blueprint §5.6).
   *
   * The thread is paged, never read whole: the latest page by
   * default (limit 50, max 100), older pages with `before`, new
   * messages with `after`. When both cursors are given, `after`
   * wins and the request behaves exactly like an `after` poll.
   * Ordering is stable on (createdAt, id)
   * and the cursor is resolved to its row first, so a page never
   * repeats or skips a message written between two reads. A
   * cursor from another conversation is 404, like the booking
   * itself. Reading never marks anything read.
   */
  async getMessages(
    userId: string,
    role: UserRole,
    bookingId: string,
    query: { limit?: number; before?: string; after?: string } = {},
  ): Promise<ConversationResponse> {
    await this.loadBookingForReader(userId, role, bookingId);
    const conversation = await this.prisma.conversation.findUnique({
      where: { bookingId },
      select: { id: true },
    });
    if (conversation === null) {
      return { conversationId: null, messages: [], hasMore: false, oldestId: null, newestId: null };
    }
    const limit = Math.min(Math.max(query.limit ?? MESSAGE_PAGE_LIMIT, 1), MESSAGE_MAX_LIMIT);
    const direction = query.after !== undefined ? 'after' : 'before';
    const cursorId = query.after ?? query.before;
    let cursor: { createdAt: Date; id: string } | null = null;
    if (cursorId !== undefined) {
      const row = await this.prisma.message.findUnique({
        where: { id: cursorId },
        select: { id: true, conversationId: true, createdAt: true },
      });
      if (row === null || row.conversationId !== conversation.id) {
        throw new NotFoundException(NOT_FOUND);
      }
      cursor = { createdAt: row.createdAt, id: row.id };
    }
    const where: Prisma.MessageWhereInput = { conversationId: conversation.id };
    if (cursor !== null) {
      // Stable (createdAt, id) tuple comparison: messages made
      // in the same millisecond still order deterministically.
      if (direction === 'after') {
        where.OR = [
          { createdAt: { gt: cursor.createdAt } },
          { createdAt: cursor.createdAt, id: { gt: cursor.id } },
        ];
      } else {
        where.OR = [
          { createdAt: { lt: cursor.createdAt } },
          { createdAt: cursor.createdAt, id: { lt: cursor.id } },
        ];
      }
    }
    // Newest-first with one extra row to learn whether an older
    // page exists, then reversed back to chronological order.
    const rows = await this.prisma.message.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      include: { sender: { select: { displayName: true } } },
    });
    const hasOlder = rows.length > limit;
    const page = (hasOlder ? rows.slice(0, limit) : rows).reverse();
    return {
      conversationId: conversation.id,
      messages: page.map((row) => toMessageResponse(row)),
      // hasMore means "an older page exists". For an `after`
      // poll there is no older direction — the client appends.
      hasMore: direction === 'after' ? false : hasOlder,
      oldestId: page[0]?.id ?? null,
      newestId: page[page.length - 1]?.id ?? null,
    };
  }

  async sendMessage(
    userId: string,
    bookingId: string,
    body: string,
    idempotencyKey: string | null = null,
  ): Promise<MessageResponse> {
    const requestHash = idempotencyRequestHash({ bookingId, body });
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      select: { id: true, ownerId: true, borrowerId: true },
    });
    if (booking === null) throw new NotFoundException(NOT_FOUND);
    const isParticipant = booking.ownerId === userId || booking.borrowerId === userId;
    if (!isParticipant) throw new NotFoundException(NOT_FOUND);
    await this.requireActiveUser(userId);
    // Blocking (blueprint §24) stops messages both ways in a
    // booking conversation; history stays readable.
    const otherId = booking.ownerId === userId ? booking.borrowerId : booking.ownerId;
    const block = await this.prisma.userBlock.findFirst({
      where: {
        OR: [
          { blockerId: otherId, blockedId: userId },
          { blockerId: userId, blockedId: otherId },
        ],
      },
      select: { blockerId: true },
    });
    if (block !== null) {
      throw new ForbiddenException({
        code: 'BLOCKED',
        message:
          block.blockerId === userId
            ? 'You have blocked this member. Unblock them to send a message.'
            : 'You cannot message this member.',
      });
    }
    const limit = this.rateLimit.check(
      `messages:user:${userId}`,
      MESSAGE_RATE_LIMIT.max,
      MESSAGE_RATE_LIMIT.windowMs,
    );
    if (!limit.allowed) {
      throw new HttpException(
        {
          code: 'RATE_LIMITED',
          message: 'Too many messages. Please wait a little and try again.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const created = await this.prisma.$transaction(async (tx) => {
      if (idempotencyKey !== null) {
        await lockIdempotencyKey(tx, userId, 'message.create', idempotencyKey);
        const replay = await findIdempotentReplay<MessageResponse>(
          tx,
          userId,
          'message.create',
          idempotencyKey,
          requestHash,
        );
        if (replay !== null) return replay;
      }
      // Same pair serialization as booking requests: a block
      // committed while this send was being prepared must stop
      // the message, and a send that wins the lock stands.
      await lockUserPair(tx, userId, otherId);
      const currentBlock = await tx.userBlock.findFirst({
        where: {
          OR: [
            { blockerId: otherId, blockedId: userId },
            { blockerId: userId, blockedId: otherId },
          ],
        },
        select: { blockerId: true },
      });
      if (currentBlock !== null) {
        throw new ForbiddenException({
          code: 'BLOCKED',
          message:
            currentBlock.blockerId === userId
              ? 'You have blocked this member. Unblock them to send a message.'
              : 'You cannot message this member.',
        });
      }
      const conversation = await tx.conversation.upsert({
        where: { bookingId },
        update: {},
        create: { bookingId },
      });
      const message = await tx.message.create({
        data: { conversationId: conversation.id, senderId: userId, body },
        include: { sender: { select: { displayName: true } } },
      });
      // Notify the other participant without any message text.
      await this.notifications.createInTransaction(tx, {
        userId: otherId,
        type: 'MESSAGE_RECEIVED',
        title: 'New message',
        body: 'You have a new message about a booking.',
        targetType: 'BOOKING',
        targetId: bookingId,
      });
      const response = toMessageResponse(message);
      if (idempotencyKey !== null) {
        await storeIdempotentResponse(
          tx,
          userId,
          'message.create',
          idempotencyKey,
          requestHash,
          201,
          response,
        );
      }
      return response;
    });
    return created;
  }

  /** Mark the other participant's unread messages read. Returns
   * how many were marked. Participants only. */
  async markRead(userId: string, bookingId: string): Promise<{ marked: number }> {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      select: { id: true, ownerId: true, borrowerId: true },
    });
    if (booking === null) throw new NotFoundException(NOT_FOUND);
    const isParticipant = booking.ownerId === userId || booking.borrowerId === userId;
    if (!isParticipant) throw new NotFoundException(NOT_FOUND);
    const conversation = await this.prisma.conversation.findUnique({
      where: { bookingId },
      select: { id: true },
    });
    if (conversation === null) return { marked: 0 };
    const result = await this.prisma.message.updateMany({
      where: { conversationId: conversation.id, senderId: { not: userId }, readAt: null },
      data: { readAt: new Date() },
    });
    return { marked: result.count };
  }
}
