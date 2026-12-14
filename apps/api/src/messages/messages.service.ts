import {
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { UserRole } from '@prisma/client';
import { RateLimitStore } from '../auth/rate-limit.store';
import { PrismaService } from '../database/prisma.service';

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
}

const NOT_FOUND = { code: 'NOT_FOUND', message: 'Booking not found.' };

/** At most 20 messages per user in a 5-minute window. */
const MESSAGE_RATE_LIMIT = { max: 20, windowMs: 5 * 60 * 1000 };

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
      select: { status: true },
    });
    if (user === null || user.status !== 'ACTIVE') {
      throw new ConflictException({
        code: 'ACCOUNT_NOT_ACTIVE',
        message: 'Your account is not active, so you cannot do that.',
      });
    }
  }

  async getMessages(
    userId: string,
    role: UserRole,
    bookingId: string,
  ): Promise<ConversationResponse> {
    await this.loadBookingForReader(userId, role, bookingId);
    const conversation = await this.prisma.conversation.findUnique({
      where: { bookingId },
      select: { id: true },
    });
    if (conversation === null) return { conversationId: null, messages: [] };
    const rows = await this.prisma.message.findMany({
      where: { conversationId: conversation.id },
      orderBy: { createdAt: 'asc' },
      include: { sender: { select: { displayName: true } } },
    });
    return { conversationId: conversation.id, messages: rows.map((row) => toMessageResponse(row)) };
  }

  async sendMessage(userId: string, bookingId: string, body: string): Promise<MessageResponse> {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      select: { id: true, ownerId: true, borrowerId: true },
    });
    if (booking === null) throw new NotFoundException(NOT_FOUND);
    const isParticipant = booking.ownerId === userId || booking.borrowerId === userId;
    if (!isParticipant) throw new NotFoundException(NOT_FOUND);
    await this.requireActiveUser(userId);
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
      const conversation = await tx.conversation.upsert({
        where: { bookingId },
        update: {},
        create: { bookingId },
      });
      return tx.message.create({
        data: { conversationId: conversation.id, senderId: userId, body },
        include: { sender: { select: { displayName: true } } },
      });
    });
    return toMessageResponse(created);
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
