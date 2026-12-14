import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';

/**
 * Thread paging (correction E, blueprint §5.6).
 *
 * A thread can grow without bound, so reads are paged: the
 * latest page by default (limit 50, max 100), older pages with
 * `before` (the oldest message id seen so far) and new messages
 * with `after` (the newest message id seen so far, for the 30s
 * poll). The cursor is a message id; ordering is stable on the
 * (createdAt, id) tuple, so a page never repeats or skips a
 * message written between two reads.
 */
export class GetMessagesQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional()
  @IsUUID()
  before?: string;

  @IsOptional()
  @IsUUID()
  after?: string;
}
