import { ApiProperty } from '@nestjs/swagger';

/** One message in a booking conversation. */
export class ChatMessageResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  conversationId!: string;

  @ApiProperty({ format: 'uuid' })
  senderId!: string;

  @ApiProperty()
  senderDisplayName!: string;

  @ApiProperty()
  body!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  readAt!: string | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}

/**
 * One page of a booking conversation, oldest first. Page
 * backwards with `before=<oldestId>` and poll forwards with
 * `after=<newestId>`; when both are sent, `after` wins.
 */
export class ConversationResponseDto {
  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'Null until the first message creates the conversation.',
  })
  conversationId!: string | null;

  @ApiProperty({ type: [ChatMessageResponseDto] })
  messages!: ChatMessageResponseDto[];

  @ApiProperty({ description: 'Older messages exist beyond this page.' })
  hasMore!: boolean;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  oldestId!: string | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  newestId!: string | null;
}
