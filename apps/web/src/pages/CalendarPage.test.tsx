import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import CalendarPage from './CalendarPage';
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

vi.mock('../lib/auth', () => ({
  useAuth: () => ({ user: { id: 'user-1', displayName: 'Test', role: 'USER' } }),
}));

function isoAt(dayOffset: number): string {
  const date = new Date();
  date.setDate(date.getDate() + dayOffset);
  date.setHours(10, 0, 0, 0);
  return date.toISOString();
}

function makeBooking(overrides: Partial<Booking> = {}): Booking {
  return {
    id: 'booking-1',
    version: 1,
    listing: {
      id: 'listing-1',
      slug: 'drill',
      title: 'Power Drill',
      includedAccessories: null,
      images: [],
    },
    owner: { id: 'user-2', displayName: 'Owner' },
    borrower: { id: 'user-1', displayName: 'Test' },
    startAt: isoAt(0),
    endAt: isoAt(3),
    status: 'APPROVED',
    requestMessage: null,
    approvedAt: isoAt(-1),
    cancelledAt: null,
    completedAt: null,
    returnedAt: null,
    createdAt: isoAt(-2),
    updatedAt: isoAt(-1),
    ...overrides,
  } as Booking;
}

function paged(items: Booking[]): unknown {
  return { items, page: 1, limit: 50, total: items.length, totalPages: 1 };
}

describe('CalendarPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('plots borrowed and lent bookings, hides cancelled ones, and navigates months', async () => {
    mockList.mockImplementation((params: unknown) => {
      const role = (params as { role: string }).role;
      if (role === 'borrowed') {
        return Promise.resolve(
          paged([
            makeBooking(),
            makeBooking({
              id: 'booking-2',
              listing: {
                id: 'listing-2',
                slug: 'tent',
                title: 'Cancelled Tent',
                includedAccessories: null,
                images: [],
              },
              status: 'CANCELLED',
            }),
          ]),
        );
      }
      return Promise.resolve(
        paged([
          makeBooking({
            id: 'booking-3',
            listing: {
              id: 'listing-3',
              slug: 'camera',
              title: 'Lent Camera',
              includedAccessories: null,
              images: [],
            },
            startAt: isoAt(1),
            endAt: isoAt(2),
          }),
        ]),
      );
    });
    render(
      <MemoryRouter>
        <CalendarPage />
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getAllByText('Power Drill').length).toBeGreaterThan(0));
    // Half-open: today, tomorrow and the next day, but the
    // return day itself is free. Near a month boundary some of
    // those days fall in the next month, so at least today shows.
    expect(screen.getAllByText('Power Drill').length).toBeLessThanOrEqual(3);
    expect(screen.queryByText('Cancelled Tent')).toBeNull();
    const monthLabel = screen.getByText(
      new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }).format(new Date()),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
    await waitFor(() => expect(monthLabel.textContent).not.toBe(''));
    expect(
      screen.queryByText(
        new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }).format(new Date()),
      ),
    ).toBeNull();
  });

  it('hides post-return disputes but shows live disputes', async () => {
    mockList.mockImplementation((params: unknown) => {
      const role = (params as { role: string }).role;
      if (role !== 'borrowed') return Promise.resolve(paged([]));
      return Promise.resolve(
        paged([
          makeBooking({
            id: 'booking-returned-dispute',
            listing: {
              id: 'listing-4',
              slug: 'returned-drill',
              title: 'Returned Drill Case',
              includedAccessories: null,
              images: [],
            },
            status: 'DISPUTED',
            returnedAt: isoAt(-1),
            completedAt: isoAt(-1),
          }),
          makeBooking({
            id: 'booking-live-dispute',
            listing: {
              id: 'listing-5',
              slug: 'held-camera',
              title: 'Held Camera Case',
              includedAccessories: null,
              images: [],
            },
            status: 'DISPUTED',
            returnedAt: null,
          }),
        ]),
      );
    });
    render(
      <MemoryRouter>
        <CalendarPage />
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getAllByText('Held Camera Case').length).toBeGreaterThan(0));
    expect(screen.queryByText('Returned Drill Case')).toBeNull();
  });

  it('shows an error state when bookings cannot load', async () => {
    mockList.mockRejectedValue(new Error('Network error'));
    render(
      <MemoryRouter>
        <CalendarPage />
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getByText(/Could not load your bookings/)).toBeTruthy());
  });
});
