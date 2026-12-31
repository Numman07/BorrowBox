import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AdminMfaGuard } from '../account/mfa.guard';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { MarkedResponseDto } from '../common/response.dto';
import { ConversationResponseDto, ChatMessageResponseDto } from './dto/message-response.dto';
import { CsrfGuard } from '../auth/csrf.guard';
import { SessionAuthGuard } from '../auth/session-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import type { SessionUser } from '../auth/session.service';
import { SendMessageDto } from './dto/send-message.dto';
import { GetMessagesQueryDto } from './dto/get-messages.dto';
import { MessagesService } from './messages.service';
import { normalizeIdempotencyKey } from '../common/idempotency';

/**
 * Booking-scoped conversations (blueprint §5.6, §11.4).
 * One conversation per booking, between its owner and borrower.
 * No unrestricted public messaging in the MVP.
 */
@ApiTags('Messages')
@Controller('bookings')
@UseGuards(SessionAuthGuard, CsrfGuard, AdminMfaGuard)
export class MessagesController {
  constructor(private readonly messagesService: MessagesService) {}

  @Get(':id/messages')
  @ApiOkResponse({ type: ConversationResponseDto })
  async getMessages(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: GetMessagesQueryDto,
  ) {
    return this.messagesService.getMessages(user.id, user.role, id, query);
  }

  @Post(':id/messages')
  @HttpCode(HttpStatus.CREATED)
  @ApiCreatedResponse({ type: ChatMessageResponseDto })
  async sendMessage(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SendMessageDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.messagesService.sendMessage(
      user.id,
      id,
      dto.body,
      normalizeIdempotencyKey(idempotencyKey),
    );
  }

  @Post(':id/messages/read')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: MarkedResponseDto })
  async markRead(@CurrentUser() user: SessionUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.messagesService.markRead(user.id, id);
  }
}
