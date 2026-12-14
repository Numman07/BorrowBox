import 'reflect-metadata';
import { BookingsController, ListingBookingsController } from './bookings.controller';
import { BookingDecisionDto } from './dto/booking-decision.dto';
import { CreateBookingDto } from './dto/create-booking.dto';
import { HandoverNotesDto } from './dto/handover-notes.dto';
import { ListBookingsQueryDto } from './dto/list-bookings-query.dto';
import { OpenDisputeDto } from './dto/open-dispute.dto';

/**
 * Regression test for the Phase 3 DTO bug: DTOs used as @Body() or
 * @Query() parameter types must be value imports, never
 * `import type`, or Nest's design:paramtypes metadata collapses to
 * Object and the global ValidationPipe either rejects every
 * property or skips validation entirely (in the production build).
 */
describe('booking DTO metadata', () => {
  it('keeps ListBookingsQueryDto as the @Query() parameter type', () => {
    const paramTypes = Reflect.getMetadata(
      'design:paramtypes',
      BookingsController.prototype,
      'listMyBookings',
    ) as unknown[];
    expect(paramTypes[1]).toBe(ListBookingsQueryDto);
  });

  it('keeps BookingDecisionDto as the @Body() parameter type of reject', () => {
    const paramTypes = Reflect.getMetadata(
      'design:paramtypes',
      BookingsController.prototype,
      'rejectBooking',
    ) as unknown[];
    expect(paramTypes[2]).toBe(BookingDecisionDto);
  });

  it('keeps BookingDecisionDto as the @Body() parameter type of cancel', () => {
    const paramTypes = Reflect.getMetadata(
      'design:paramtypes',
      BookingsController.prototype,
      'cancelBooking',
    ) as unknown[];
    expect(paramTypes[2]).toBe(BookingDecisionDto);
  });

  it('keeps CreateBookingDto as the @Body() parameter type of request', () => {
    const paramTypes = Reflect.getMetadata(
      'design:paramtypes',
      ListingBookingsController.prototype,
      'requestBooking',
    ) as unknown[];
    expect(paramTypes[2]).toBe(CreateBookingDto);
  });

  it('keeps HandoverNotesDto as the @Body() parameter type of the handover steps', () => {
    for (const method of ['readyForPickup', 'confirmPickup', 'requestReturn', 'confirmReturn']) {
      const paramTypes = Reflect.getMetadata(
        'design:paramtypes',
        BookingsController.prototype,
        method,
      ) as unknown[];
      expect(paramTypes[2]).toBe(HandoverNotesDto);
    }
  });

  it('keeps OpenDisputeDto as the @Body() parameter type of openDispute', () => {
    const paramTypes = Reflect.getMetadata(
      'design:paramtypes',
      BookingsController.prototype,
      'openDispute',
    ) as unknown[];
    expect(paramTypes[2]).toBe(OpenDisputeDto);
  });
});
