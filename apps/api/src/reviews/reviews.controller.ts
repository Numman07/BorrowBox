import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { PublicReviewsResponseDto, ReviewResponseDto } from './dto/review-response.dto';
import { CsrfGuard } from '../auth/csrf.guard';
import { SessionAuthGuard } from '../auth/session-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import type { SessionUser } from '../auth/session.service';
import { SubmitReviewDto } from './dto/submit-review.dto';
import { ReviewsService } from './reviews.service';

/**
 * Reviews (blueprint §5.7, §11.4). One review per reviewer per
 * completed booking; the reviewee is the other participant.
 * New reviews start PENDING in the moderation queue.
 */
@ApiTags('Reviews')
@Controller('bookings')
@UseGuards(SessionAuthGuard, CsrfGuard)
export class ReviewsController {
  constructor(private readonly reviewsService: ReviewsService) {}

  @Post(':id/reviews')
  @HttpCode(HttpStatus.CREATED)
  @ApiCreatedResponse({ type: ReviewResponseDto })
  async submitReview(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SubmitReviewDto,
  ) {
    return this.reviewsService.submitReview(user.id, id, dto);
  }
}

/**
 * Public reviews received by a user: APPROVED reviews only,
 * with the review count and an average only when at least three
 * approved reviews exist. No authentication needed.
 */
@ApiTags('Reviews')
@Controller('users')
export class PublicReviewsController {
  constructor(private readonly reviewsService: ReviewsService) {}

  @Get(':id/reviews')
  @ApiOkResponse({ type: PublicReviewsResponseDto })
  async listReviews(@Param('id', ParseUUIDPipe) id: string) {
    return this.reviewsService.listReviewsForUser(id);
  }
}
