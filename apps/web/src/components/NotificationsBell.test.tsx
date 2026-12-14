import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import NotificationsBell from './NotificationsBell';
import type * as ApiModule from '../lib/api';

const mockList = vi.fn<(...args: unknown[]) => Promise<unknown>>();

vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    notificationsApi: {
      list: (...args: unknown[]) => mockList(...args),
    },
  };
});

let currentUser: { id: string; displayName: string } | null = {
  id: 'user-1',
  displayName: 'Ayesha',
};

vi.mock('../lib/auth', () => ({
  useAuth: () => ({ user: currentUser }),
}));

function renderBell(): void {
  render(
    <MemoryRouter>
      <NotificationsBell />
    </MemoryRouter>,
  );
}

describe('NotificationsBell', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    currentUser = { id: 'user-1', displayName: 'Ayesha' };
    mockList.mockResolvedValue({
      notifications: [],
      unreadCount: 3,
      total: 3,
      page: 1,
      limit: 1,
    });
  });

  it('shows the unread count as a badge and links to the notifications page', async () => {
    renderBell();
    const link = await screen.findByRole('link', { name: 'Notifications, 3 unread' });
    expect(link).toHaveAttribute('href', '/notifications');
    expect(await screen.findByText('3')).toBeTruthy();
  });

  it('caps the badge at 9+', async () => {
    mockList.mockResolvedValue({
      notifications: [],
      unreadCount: 27,
      total: 27,
      page: 1,
      limit: 1,
    });
    renderBell();
    expect(await screen.findByText('9+')).toBeTruthy();
  });

  it('shows no badge when there is nothing unread', async () => {
    mockList.mockResolvedValue({
      notifications: [],
      unreadCount: 0,
      total: 0,
      page: 1,
      limit: 1,
    });
    renderBell();
    const link = await screen.findByRole('link', { name: 'Notifications' });
    expect(link).toBeTruthy();
    expect(screen.queryByText('0')).toBeNull();
  });

  it('renders nothing when logged out', () => {
    currentUser = null;
    renderBell();
    expect(screen.queryByRole('link')).toBeNull();
    expect(mockList).not.toHaveBeenCalled();
  });
});
