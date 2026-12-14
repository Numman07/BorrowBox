import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CsrfGuard } from '../auth/csrf.guard';
import { SessionAuthGuard } from '../auth/session-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import type { SessionUser } from '../auth/session.service';
import { BookingsService } from './bookings.service';
import { BookingDecisionDto } from './dto/booking-decision.dto';
import { CreateBookingDto } from './dto/create-booking.dto';
import { ListBookingsQueryDto } from './dto/list-bookings-query.dto';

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
}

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
