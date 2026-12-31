import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SupportTicketStatus } from '../generated/prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AuditService } from '../common/audit.service';
import { NotificationsService } from '../notifications/notifications.service';

const NOT_FOUND = { code: 'NOT_FOUND', message: 'Support ticket not found.' };

/**
 * General member support (Phase 12), distinct from misconduct
 * reports and booking disputes. Members see their own tickets
 * and replies; staff see a private paged queue and can leave
 * staff-only notes that are never returned to the member.
 */
@Injectable()
export class SupportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  private view(
    ticket: {
      id: string;
      memberId: string;
      assigneeId: string | null;
      subject: string;
      category: string;
      status: string;
      createdAt: Date;
      updatedAt: Date;
      messages?: Array<{
        id: string;
        authorId: string;
        body: string;
        staffOnly: boolean;
        createdAt: Date;
        author: { displayName: string; role: string };
      }>;
    },
    forStaff: boolean,
  ) {
    return {
      id: ticket.id,
      memberId: ticket.memberId,
      assigneeId: ticket.assigneeId,
      subject: ticket.subject,
      category: ticket.category,
      status: ticket.status,
      createdAt: ticket.createdAt.toISOString(),
      updatedAt: ticket.updatedAt.toISOString(),
      messages: (ticket.messages ?? [])
        .filter((message) => forStaff || !message.staffOnly)
        .map((message) => ({
          id: message.id,
          authorId: message.authorId,
          authorName: message.author.displayName,
          authorRole: message.author.role,
          body: message.body,
          staffOnly: forStaff ? message.staffOnly : false,
          createdAt: message.createdAt.toISOString(),
        })),
    };
  }

  async create(memberId: string, subject: string, category: string, body: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: memberId },
      select: { status: true },
    });
    if (user === null || user.status === 'SUSPENDED' || user.status === 'DELETION_PENDING') {
      throw new ForbiddenException({
        code: 'ACCOUNT_NOT_ACTIVE',
        message: 'Your account cannot open support tickets right now.',
      });
    }
    const openCount = await this.prisma.supportTicket.count({
      where: { memberId, status: { in: ['OPEN', 'WAITING_STAFF', 'WAITING_MEMBER'] } },
    });
    if (openCount >= 5) {
      throw new ConflictException({
        code: 'SUPPORT_LIMIT',
        message: 'You already have 5 open support tickets. Please wait for a reply.',
      });
    }
    const ticket = await this.prisma.$transaction(async (tx) => {
      const created = await tx.supportTicket.create({
        data: { memberId, subject, category },
      });
      await tx.supportMessage.create({
        data: { ticketId: created.id, authorId: memberId, body },
      });
      return tx.supportTicket.findUniqueOrThrow({
        where: { id: created.id },
        include: {
          messages: {
            orderBy: { createdAt: 'asc' },
            include: { author: { select: { displayName: true, role: true } } },
          },
        },
      });
    });
    return this.view(ticket, false);
  }

  async listMine(memberId: string, page: number, limit: number) {
    const [total, rows] = await Promise.all([
      this.prisma.supportTicket.count({ where: { memberId } }),
      this.prisma.supportTicket.findMany({
        where: { memberId },
        orderBy: { updatedAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);
    return { items: rows.map((row) => this.view(row, false)), total, page, limit };
  }

  async getMine(memberId: string, id: string) {
    const ticket = await this.prisma.supportTicket.findUnique({
      where: { id },
      include: {
        messages: {
          orderBy: { createdAt: 'asc' },
          include: { author: { select: { displayName: true, role: true } } },
        },
      },
    });
    if (ticket === null || ticket.memberId !== memberId) throw new NotFoundException(NOT_FOUND);
    return this.view(ticket, false);
  }

  async replyMine(memberId: string, id: string, body: string) {
    const ticket = await this.prisma.supportTicket.findUnique({ where: { id } });
    if (ticket === null || ticket.memberId !== memberId) throw new NotFoundException(NOT_FOUND);
    if (ticket.status === 'CLOSED') {
      throw new ConflictException({ code: 'TICKET_CLOSED', message: 'This ticket is closed.' });
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.supportMessage.create({ data: { ticketId: id, authorId: memberId, body } });
      await tx.supportTicket.update({ where: { id }, data: { status: 'WAITING_STAFF' } });
    });
    return this.getMine(memberId, id);
  }

  async listStaff(status: string | undefined, page: number, limit: number) {
    const allowed: SupportTicketStatus[] = [
      'OPEN',
      'WAITING_MEMBER',
      'WAITING_STAFF',
      'RESOLVED',
      'CLOSED',
    ];
    if (status !== undefined && !allowed.includes(status as SupportTicketStatus)) {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Invalid status.' });
    }
    const where = status !== undefined ? { status: status as SupportTicketStatus } : {};
    const [total, rows] = await Promise.all([
      this.prisma.supportTicket.count({ where }),
      this.prisma.supportTicket.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: { member: { select: { displayName: true, email: true } } },
      }),
    ]);
    return {
      items: rows.map((row) => ({
        ...this.view(row, true),
        memberName: row.member.displayName,
        memberEmail: row.member.email,
      })),
      total,
      page,
      limit,
    };
  }

  async getStaff(id: string) {
    const ticket = await this.prisma.supportTicket.findUnique({
      where: { id },
      include: {
        messages: {
          orderBy: { createdAt: 'asc' },
          include: { author: { select: { displayName: true, role: true } } },
        },
      },
    });
    if (ticket === null) throw new NotFoundException(NOT_FOUND);
    return this.view(ticket, true);
  }

  async replyStaff(
    staffId: string,
    id: string,
    body: string,
    status: string | undefined,
    staffOnly: boolean,
  ) {
    const ticket = await this.prisma.supportTicket.findUnique({ where: { id } });
    if (ticket === null) throw new NotFoundException(NOT_FOUND);
    await this.prisma.$transaction(async (tx) => {
      await tx.supportMessage.create({
        data: { ticketId: id, authorId: staffId, body, staffOnly },
      });
      await tx.supportTicket.update({
        where: { id },
        data: {
          assigneeId: staffId,
          status: (status ?? (staffOnly ? ticket.status : 'WAITING_MEMBER')) as SupportTicketStatus,
        },
      });
      await this.audit.append(tx, {
        actorId: staffId,
        action: staffOnly ? 'SUPPORT_NOTE_ADDED' : 'SUPPORT_REPLIED',
        targetType: 'USER',
        targetId: ticket.memberId,
        metadata: { ticketId: id },
      });
      if (!staffOnly) {
        await this.notifications.createInTransaction(tx, {
          userId: ticket.memberId,
          type: 'REPORT_UPDATED',
          title: 'Support replied',
          body: `Support replied to "${ticket.subject}".`,
          targetType: 'USER',
          targetId: ticket.memberId,
        });
      }
    });
    return this.getStaff(id);
  }
}
