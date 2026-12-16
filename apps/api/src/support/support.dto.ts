import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsOptional, IsString, Length } from 'class-validator';

export class CreateSupportTicketDto {
  @ApiProperty()
  @IsString()
  @Length(3, 150)
  subject!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsIn(['general', 'account', 'booking', 'safety', 'technical'])
  category?: string;

  @ApiProperty()
  @IsString()
  @Length(3, 4000)
  body!: string;
}

export class SupportReplyDto {
  @ApiProperty()
  @IsString()
  @Length(1, 4000)
  body!: string;
}

export class StaffSupportReplyDto {
  @ApiProperty()
  @IsString()
  @Length(1, 4000)
  body!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsIn(['OPEN', 'WAITING_MEMBER', 'WAITING_STAFF', 'RESOLVED', 'CLOSED'])
  status?: string;

  @ApiProperty({ required: false, description: 'Staff-only note, never shown to the member.' })
  @IsOptional()
  @IsBoolean()
  staffOnly?: boolean;
}

export class SupportMessageResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  authorId!: string;

  @ApiProperty()
  authorName!: string;

  @ApiProperty()
  authorRole!: string;

  @ApiProperty()
  body!: string;

  @ApiProperty()
  staffOnly!: boolean;

  @ApiProperty()
  createdAt!: string;
}

export class SupportTicketResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  memberId!: string;

  @ApiProperty({ nullable: true })
  assigneeId!: string | null;

  @ApiProperty()
  subject!: string;

  @ApiProperty()
  category!: string;

  @ApiProperty()
  status!: string;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty()
  updatedAt!: string;

  @ApiProperty({ type: [SupportMessageResponseDto] })
  messages!: SupportMessageResponseDto[];
}

export class SupportTicketsListResponseDto {
  @ApiProperty({ type: [SupportTicketResponseDto] })
  items!: SupportTicketResponseDto[];

  @ApiProperty()
  total!: number;

  @ApiProperty()
  page!: number;

  @ApiProperty()
  limit!: number;
}
