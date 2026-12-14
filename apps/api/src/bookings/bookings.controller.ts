import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { FileInterceptor } from '@nestjs/platform-express';
import { RateLimit } from '../auth/rate-limit.decorator';
import type { UploadedImageFile } from '../storage/image-validation';
import type { Response } from 'express';
import { CsrfGuard } from '../auth/csrf.guard';
import { SessionAuthGuard } from '../auth/session-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import type { SessionUser } from '../auth/session.service';
import { BookingsService } from './bookings.service';
import { BookingDecisionDto } from './dto/booking-decision.dto';
import { CreateBookingDto } from './dto/create-booking.dto';
import { HandoverNotesDto } from './dto/handover-notes.dto';
import { ListBookingsQueryDto } from './dto/list-bookings-query.dto';
import { OpenDisputeDto } from './dto/open-dispute.dto';

@ApiTags('Bookings')
@Controller('bookings')
@UseGuards(SessionAuthGuard, CsrfGuard)
export class BookingsController {
  constructor(private readonly bookingsService: BookingsService) {}

  @Get()
  async listMyBookings(@CurrentUser() user: SessionUser, @Query() query: ListBookingsQueryDto) {
    return this.bookingsService.listMyBookings(
      user.id,
      query.role,
      query.status,
      query.page ?? 1,
      query.limit ?? 20,
    );
  }

  @Get(':id')
  async getBookingDetail(@CurrentUser() user: SessionUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.bookingsService.getBookingDetail(user.id, id);
  }

  @Post(':id/approve')
  @HttpCode(HttpStatus.OK)
  async approveBooking(@CurrentUser() user: SessionUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.bookingsService.approveBooking(user.id, id);
  }

  @Post(':id/reject')
  @HttpCode(HttpStatus.OK)
  async rejectBooking(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: BookingDecisionDto,
  ) {
    return this.bookingsService.rejectBooking(user.id, id, dto);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  async cancelBooking(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: BookingDecisionDto,
  ) {
    return this.bookingsService.cancelBooking(user.id, id, dto);
  }

  @Post(':id/ready-for-pickup')
  @HttpCode(HttpStatus.OK)
  async readyForPickup(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: HandoverNotesDto,
  ) {
    return this.bookingsService.readyForPickup(user.id, id, dto);
  }

  @Post(':id/confirm-pickup')
  @HttpCode(HttpStatus.OK)
  async confirmPickup(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: HandoverNotesDto,
  ) {
    return this.bookingsService.confirmPickup(user.id, id, dto);
  }

  @Post(':id/request-return')
  @HttpCode(HttpStatus.OK)
  async requestReturn(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: HandoverNotesDto,
  ) {
    return this.bookingsService.requestReturn(user.id, id, dto);
  }

  @Post(':id/confirm-return')
  @HttpCode(HttpStatus.OK)
  async confirmReturn(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: HandoverNotesDto,
  ) {
    return this.bookingsService.confirmReturn(user.id, id, dto);
  }

  @Post(':id/disputes')
  @HttpCode(HttpStatus.CREATED)
  async openDispute(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: OpenDisputeDto,
  ) {
    return this.bookingsService.openDispute(user.id, id, dto);
  }

  @Post(':id/evidence')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['image'],
      properties: {
        image: { type: 'string', format: 'binary', description: 'JPEG, PNG or WebP, up to 5 MB.' },
      },
    },
  })
  @RateLimit({ prefix: 'booking-evidence-upload', max: 60, windowMs: 60 * 1000 })
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(FileInterceptor('image'))
  async uploadEvidence(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: UploadedImageFile | undefined,
  ) {
    return this.bookingsService.uploadEvidence(user.id, id, file);
  }

  @Get(':id/evidence/:attachmentId')
  async getEvidence(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const file = await this.bookingsService.getEvidenceFile(user.id, id, attachmentId);
    if (file === null) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Evidence not found.' });
    }
    const buffer = await this.bookingsService.readEvidenceFile(file.path);
    // Private evidence is participant-only: never let a shared
    // cache store it.
    res.type(file.mime).set('Cache-Control', 'private, no-store').send(buffer);
  }
}

@ApiTags('Bookings')
@Controller('listings')
@UseGuards(SessionAuthGuard, CsrfGuard)
export class ListingBookingsController {
  constructor(private readonly bookingsService: BookingsService) {}

  @Post(':id/bookings')
  @HttpCode(HttpStatus.CREATED)
  async requestBooking(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateBookingDto,
  ) {
    return this.bookingsService.requestBooking(user.id, id, dto);
  }
}
