import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import BookingsPage from './BookingsPage';
import type * as ApiModule from '../lib/api';
import type { Booking } from '../lib/api';

const mockList = vi.fn<(...args: unknown[]) => Promise<unknown>>();

vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    bookingsApi: {
      list: (...args: unknown[]) => mockList(...args),
    },
  };
});

function makeBooking(id: string, status: string): Booking {
  return {
    id,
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
    status,
    requestMessage: null,
    approvedAt: null,
    cancelledAt: null,
    completedAt: null,
    returnedAt: null,
    createdAt: '2026-12-13T00:00:00.000Z',
    updatedAt: '2026-12-13T00:00:00.000Z',
  };
}

let mockUser: { id: string; displayName: string } | null = null;

vi.mock('../lib/auth', () => ({
  useAuth: () => ({ user: mockUser }),
}));

describe('BookingsPage', () => {
  beforeEach(() => {
    mockList.mockReset();
    mockUser = { id: 'user-2', displayName: 'Tanvir' };
  });

  function renderPage(): void {
    render(
      <MemoryRouter initialEntries={['/bookings']}>
        <BookingsPage />
      </MemoryRouter>,
    );
  }

  it('loads borrowed bookings by default and switches tabs', async () => {
    mockList.mockResolvedValue({
      items: [makeBooking('booking-1', 'PENDING')],
      page: 1,
      limit: 20,
      total: 1,
      totalPages: 1,
    });
    renderPage();
    await waitFor(() => {
      expect(mockList).toHaveBeenCalledWith({ role: 'borrowed' });
    });
    await waitFor(() => {
      expect(screen.getByText('Test Drill')).toBeInTheDocument();
      expect(screen.getByText('Pending')).toBeInTheDocument();
    });

    mockList.mockResolvedValue({ items: [], page: 1, limit: 20, total: 0, totalPages: 0 });
    fireEvent.click(screen.getByRole('tab', { name: 'Lent' }));
    await waitFor(() => {
      expect(mockList).toHaveBeenCalledWith({ role: 'lent' });
    });
    await waitFor(() => {
      expect(screen.getByText('Nobody has booked your items yet.')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('tab', { name: 'Incoming requests' }));
    await waitFor(() => {
      expect(mockList).toHaveBeenCalledWith({ role: 'lent', status: 'PENDING' });
    });
    await waitFor(() => {
      expect(screen.getByText('No incoming requests right now.')).toBeInTheDocument();
    });
  });

  it('asks a guest to log in', async () => {
    mockUser = null;
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole('link', { name: 'Log in' })).toBeInTheDocument();
    });
    expect(mockList).not.toHaveBeenCalled();
  });
});
