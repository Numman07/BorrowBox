import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import NotificationsPage from './NotificationsPage';
import type * as ApiModule from '../lib/api';
import type { NotificationItem } from '../lib/api';

const mockUser = { id: 'user-1', displayName: 'Ayesha', email: 'ayesha@example.com' };

const mockList = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockMarkRead = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockMarkAllRead = vi.fn<(...args: unknown[]) => Promise<unknown>>();

vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    notificationsApi: {
      list: (...args: unknown[]) => mockList(...args),
      markRead: (...args: unknown[]) => mockMarkRead(...args),
      markAllRead: (...args: unknown[]) => mockMarkAllRead(...args),
    },
  };
});

vi.mock('../lib/auth', () => ({
  useAuth: () => ({ user: mockUser }),
}));

function makeNotification(overrides: Partial<NotificationItem> = {}): NotificationItem {
  return {
    id: 'notification-1',
    type: 'BOOKING_REQUESTED',
    title: 'New booking request',
    body: 'Tanvir requested your Test Drill.',
    targetType: 'BOOKING',
    targetId: 'booking-1',
    readAt: null,
    createdAt: '2026-12-13T02:00:00.000Z',
    ...overrides,
  };
}

function renderPage(): void {
  render(
    <MemoryRouter initialEntries={['/notifications']}>
      <Routes>
        <Route path="/notifications" element={<NotificationsPage />} />
        <Route path="/bookings/:id" element={<div>Booking detail</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('NotificationsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockList.mockResolvedValue({
      notifications: [makeNotification()],
      unreadCount: 1,
      total: 1,
      page: 1,
      limit: 20,
    });
    mockMarkRead.mockResolvedValue({ readAt: '2026-12-13T02:30:00.000Z' });
    mockMarkAllRead.mockResolvedValue({ marked: 1 });
  });

  it('lists notifications with a deep link to the booking', async () => {
    renderPage();
    expect(await screen.findByText('New booking request')).toBeTruthy();
    expect(screen.getByText('Tanvir requested your Test Drill.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'View booking' })).toHaveAttribute(
      'href',
      '/bookings/booking-1',
    );
  });

  it('opening the page never marks anything read', async () => {
    renderPage();
    expect(await screen.findByText('New booking request')).toBeTruthy();
    expect(mockMarkRead).not.toHaveBeenCalled();
    expect(mockMarkAllRead).not.toHaveBeenCalled();
  });

  it('marks one notification read from its button', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Mark as read' }));
    await waitFor(() => {
      expect(mockMarkRead).toHaveBeenCalledWith('notification-1');
    });
  });

  it('marks all notifications read from the header button', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Mark all as read/ }));
    await waitFor(() => {
      expect(mockMarkAllRead).toHaveBeenCalled();
    });
  });

  it('filters to unread only', async () => {
    renderPage();
    expect(await screen.findByText('New booking request')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Unread/ }));
    await waitFor(() => {
      expect(mockList).toHaveBeenCalledWith({ page: 1, limit: 20, unreadOnly: true });
    });
  });

  it('shows an empty state when there are no notifications', async () => {
    mockList.mockResolvedValue({
      notifications: [],
      unreadCount: 0,
      total: 0,
      page: 1,
      limit: 20,
    });
    renderPage();
    expect(await screen.findByText('No notifications yet.')).toBeTruthy();
  });
});
