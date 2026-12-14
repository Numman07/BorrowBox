import { ApiProperty } from '@nestjs/swagger';

/** One review. New reviews start PENDING until moderated. */
export class ReviewResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  bookingId!: string;

  @ApiProperty({ format: 'uuid' })
  reviewerId!: string;

  @ApiProperty()
  reviewerDisplayName!: string;

  @ApiProperty({ format: 'uuid' })
  revieweeId!: string;

  @ApiProperty({ example: 5, description: 'Rating from 1 to 5.' })
  rating!: number;

  @ApiProperty({ type: String, nullable: true })
  comment!: string | null;

  @ApiProperty({ enum: ['PENDING', 'APPROVED', 'REJECTED'] })
  status!: string;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}

/**
 * Approved reviews received by one user, newest first. The
 * average is shown only when at least three approved reviews
 * exist; below that it is null.
 */
export class PublicReviewsResponseDto {
  @ApiProperty({ format: 'uuid' })
  userId!: string;

  @ApiProperty({ type: [ReviewResponseDto] })
  reviews!: ReviewResponseDto[];

  @ApiProperty({ example: 7 })
  reviewCount!: number;

  @ApiProperty({ type: Number, nullable: true, example: 4.6 })
  averageRating!: number | null;
}
