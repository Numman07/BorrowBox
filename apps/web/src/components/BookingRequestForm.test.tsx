import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import BookingRequestForm from '../components/BookingRequestForm';
import type * as ApiModule from '../lib/api';
import type { Booking } from '../lib/api';

const mockRequest = vi.fn<(...args: unknown[]) => Promise<unknown>>();

vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    bookingsApi: {
      request: (...args: unknown[]) => mockRequest(...args),
    },
  };
});

const BOOKING = {
  id: 'booking-1',
  version: 1,
  listing: {
    id: 'listing-1',
    slug: 'test-drill',
    title: 'Test Drill',
    includedAccessories: null,
    images: [],
  },
  owner: {
    id: 'owner-1',
    displayName: 'Ayesha',
    approximateArea: 'Dhanmondi',
    avatarUrl: null,
    idVerified: true,
  },
  borrower: {
    id: 'user-2',
    displayName: 'Tanvir',
    approximateArea: null,
    avatarUrl: null,
    idVerified: false,
  },
  startAt: '2026-12-20T12:00:00.000Z',
  endAt: '2026-12-23T12:00:00.000Z',
  status: 'PENDING',
  requestMessage: null,
  approvedAt: null,
  cancelledAt: null,
  completedAt: null,
  returnedAt: null,
  createdAt: '2026-12-13T00:00:00.000Z',
  updatedAt: '2026-12-13T00:00:00.000Z',
} as Booking;

/** A date `days` from today, as YYYY-MM-DD for a date input. */
function dateInput(days: number): string {
  const date = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return date.toISOString().slice(0, 10);
}

describe('BookingRequestForm', () => {
  beforeEach(() => {
    mockRequest.mockReset();
    mockRequest.mockResolvedValue(BOOKING);
  });

  function renderForm(onRequested = vi.fn()): ReturnType<typeof vi.fn> {
    render(
      <BookingRequestForm
        listingId="listing-1"
        rules="Return it clean and on time."
        onRequested={onRequested}
      />,
    );
    return onRequested;
  }

  it('shows validation errors for missing dates and unaccepted rules', async () => {
    renderForm();
    fireEvent.click(screen.getByRole('button', { name: 'Send booking request' }));
    await waitFor(() => {
      expect(screen.getByText('Choose a start date.')).toBeInTheDocument();
      expect(screen.getByText('Choose an end date.')).toBeInTheDocument();
      expect(
        screen.getByText('You must accept the pickup rules to request this item.'),
      ).toBeInTheDocument();
    });
    expect(mockRequest).not.toHaveBeenCalled();
  });

  it('rejects an end date before the start date', async () => {
    renderForm();
    fireEvent.change(screen.getByLabelText('Start date'), { target: { value: dateInput(6) } });
    fireEvent.change(screen.getByLabelText('End date'), { target: { value: dateInput(3) } });
    fireEvent.click(screen.getByRole('button', { name: 'Send booking request' }));
    await waitFor(() => {
      expect(screen.getByText('End must be after the start.')).toBeInTheDocument();
    });
    expect(mockRequest).not.toHaveBeenCalled();
  });

  it('sends noon-UTC dates and calls back with the created booking', async () => {
    const onRequested = renderForm();
    fireEvent.change(screen.getByLabelText('Start date'), { target: { value: dateInput(3) } });
    fireEvent.change(screen.getByLabelText('End date'), { target: { value: dateInput(6) } });
    fireEvent.change(screen.getByLabelText(/Message to the owner/), {
      target: { value: 'Need it for the weekend.' },
    });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Send booking request' }));
    await waitFor(() => {
      expect(mockRequest).toHaveBeenCalledWith(
        'listing-1',
        expect.objectContaining({
          acceptPickupRules: true,
          requestMessage: 'Need it for the weekend.',
        }),
      );
    });
    const [, payload] = mockRequest.mock.calls[0] as [string, Record<string, unknown>];
    expect(typeof payload['startAt']).toBe('string');
    expect((payload['startAt'] as string).endsWith('T12:00:00.000Z')).toBe(true);
    expect((payload['endAt'] as string).endsWith('T12:00:00.000Z')).toBe(true);
    expect(onRequested).toHaveBeenCalledWith(BOOKING);
  });

  it('shows the per-day fee calculation for the chosen dates', () => {
    render(
      <BookingRequestForm
        listingId="listing-1"
        rules={null}
        feePerDay="200"
        feeCurrency="BDT"
        onRequested={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText('Start date'), { target: { value: dateInput(3) } });
    fireEvent.change(screen.getByLabelText('End date'), { target: { value: dateInput(6) } });
    expect(screen.getByText(/3 days × 200 BDT = 600 BDT total fee/)).toBeInTheDocument();
  });

  it('shows free for a free listing', () => {
    renderForm();
    expect(screen.getByText('Free to borrow')).toBeInTheDocument();
  });

  it('shows the server error when the request is rejected', async () => {
    mockRequest.mockRejectedValue(
      new (await import('../lib/api')).ApiError(
        409,
        'BOOKING_CONFLICT',
        'Those dates are already booked for this item.',
      ),
    );
    renderForm();
    fireEvent.change(screen.getByLabelText('Start date'), { target: { value: dateInput(3) } });
    fireEvent.change(screen.getByLabelText('End date'), { target: { value: dateInput(6) } });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Send booking request' }));
    await waitFor(() => {
      expect(screen.getByText('Those dates are already booked for this item.')).toBeInTheDocument();
    });
  });
});
