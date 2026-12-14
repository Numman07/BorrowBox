import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import BookingDetailPage from './BookingDetailPage';
import type * as ApiModule from '../lib/api';
import type { Booking } from '../lib/api';

const mockGet = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockApprove = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockReject = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockCancel = vi.fn<(...args: unknown[]) => Promise<unknown>>();

vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    bookingsApi: {
      get: (...args: unknown[]) => mockGet(...args),
      approve: (...args: unknown[]) => mockApprove(...args),
      reject: (...args: unknown[]) => mockReject(...args),
      cancel: (...args: unknown[]) => mockCancel(...args),
    },
  };
});

function makeBooking(status: string): Booking {
  return {
    id: 'booking-1',
    listing: { id: 'listing-1', slug: 'test-drill', title: 'Test Drill', images: [] },
    owner: { id: 'owner-1', displayName: 'Ayesha', approximateArea: 'Dhanmondi', avatarUrl: null },
    borrower: { id: 'user-2', displayName: 'Tanvir', approximateArea: null, avatarUrl: null },
    startAt: '2026-12-20T12:00:00.000Z',
    endAt: '2026-12-23T12:00:00.000Z',
    status,
    requestMessage: 'Need it for the weekend.',
    approvedAt: status === 'APPROVED' ? '2026-12-13T01:00:00.000Z' : null,
    cancelledAt: null,
    completedAt: null,
    createdAt: '2026-12-13T00:00:00.000Z',
    updatedAt: '2026-12-13T00:00:00.000Z',
    events: [
      {
        id: 'event-1',
        eventType: 'REQUESTED',
        fromStatus: null,
        toStatus: 'PENDING',
        actor: { id: 'user-2', displayName: 'Tanvir' },
        note: 'Need it for the weekend.',
        createdAt: '2026-12-13T00:00:00.000Z',
      },
    ],
  };
}

let mockUser: { id: string; displayName: string } | null = null;

vi.mock('../lib/auth', () => ({
  useAuth: () => ({ user: mockUser }),
}));

describe('BookingDetailPage', () => {
  beforeEach(() => {
    mockGet.mockReset();
    mockApprove.mockReset();
    mockReject.mockReset();
    mockCancel.mockReset();
  });

  function renderPage(): void {
    render(
      <MemoryRouter initialEntries={['/bookings/booking-1']}>
        <Routes>
          <Route path="/bookings/:id" element={<BookingDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );
  }

  it('the owner sees Approve and Reject for a pending booking, and approving updates it', async () => {
    mockUser = { id: 'owner-1', displayName: 'Ayesha' };
    mockGet.mockResolvedValue(makeBooking('PENDING'));
    mockApprove.mockResolvedValue(makeBooking('APPROVED'));
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Test Drill' })).toBeInTheDocument();
    });
    expect(screen.getByText(/Requested/)).toBeInTheDocument();
    expect(screen.getAllByText('Need it for the weekend.')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Approve request' }));
    await waitFor(() => {
      expect(mockApprove).toHaveBeenCalledWith('booking-1');
    });
    await waitFor(() => {
      // Status badge plus the "Approved" timestamp row.
      expect(screen.getAllByText('Approved')).toHaveLength(2);
    });
    expect(screen.queryByRole('button', { name: 'Approve request' })).not.toBeInTheDocument();
  });

  it('the owner can reject with a reason', async () => {
    mockUser = { id: 'owner-1', displayName: 'Ayesha' };
    mockGet.mockResolvedValue(makeBooking('PENDING'));
    const rejected = makeBooking('REJECTED');
    rejected.events = [
      ...(makeBooking('PENDING').events ?? []),
      {
        id: 'event-2',
        eventType: 'REJECTED',
        fromStatus: 'PENDING',
        toStatus: 'REJECTED',
        actor: { id: 'owner-1', displayName: 'Ayesha' },
        note: 'I need it myself.',
        createdAt: '2026-12-13T01:00:00.000Z',
      },
    ];
    mockReject.mockResolvedValue(rejected);
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Reject request' })).toBeInTheDocument();
    });
    fireEvent.change(screen.getByLabelText(/Reason for rejecting/), {
      target: { value: 'I need it myself.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Reject request' }));
    await waitFor(() => {
      expect(mockReject).toHaveBeenCalledWith('booking-1', 'I need it myself.');
    });
    await waitFor(() => {
      expect(screen.getByText('I need it myself.')).toBeInTheDocument();
    });
  });

  it('the borrower sees Cancel for a pending booking, not Approve', async () => {
    mockUser = { id: 'user-2', displayName: 'Tanvir' };
    mockGet.mockResolvedValue(makeBooking('PENDING'));
    mockCancel.mockResolvedValue(makeBooking('CANCELLED'));
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Cancel booking' })).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: 'Approve request' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reject request' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel booking' }));
    await waitFor(() => {
      expect(mockCancel).toHaveBeenCalledWith('booking-1', undefined);
    });
  });

  it('the borrower can still cancel an approved booking', async () => {
    mockUser = { id: 'user-2', displayName: 'Tanvir' };
    mockGet.mockResolvedValue(makeBooking('APPROVED'));
    mockCancel.mockResolvedValue(makeBooking('CANCELLED'));
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Cancel booking' })).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: 'Approve request' })).not.toBeInTheDocument();
  });

  it('shows a waiting message when no action is available', async () => {
    mockUser = { id: 'user-2', displayName: 'Tanvir' };
    mockGet.mockResolvedValue(makeBooking('COMPLETED'));
    renderPage();
    await waitFor(() => {
      expect(screen.getByText(/No actions are available right now/)).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: 'Cancel booking' })).not.toBeInTheDocument();
  });

  it('shows not found for an unknown booking', async () => {
    mockUser = { id: 'user-2', displayName: 'Tanvir' };
    const { ApiError } = await import('../lib/api');
    mockGet.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'Booking not found.'));
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Booking not found' })).toBeInTheDocument();
    });
  });
});
