import { ApiProperty } from '@nestjs/swagger';
import { ListingSummaryResponseDto } from '../../listings/dto/listing-response.dto';

/** Whether one listing is saved by the caller. */
export class SavedStateResponseDto {
  @ApiProperty()
  saved!: boolean;

  @ApiProperty({ format: 'uuid' })
  listingId!: string;
}

/** One page of the caller's saved listings (public ones only). */
export class PaginatedSavedResponseDto {
  @ApiProperty({ type: [ListingSummaryResponseDto] })
  items!: ListingSummaryResponseDto[];

  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;

  @ApiProperty({ example: 42 })
  total!: number;

  @ApiProperty({ example: 3 })
  totalPages!: number;
}
