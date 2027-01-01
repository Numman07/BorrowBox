import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import MessagesPage from './MessagesPage';
import type * as ApiModule from '../lib/api';
import type { Booking, Message } from '../lib/api';

// jsdom does not implement scrollIntoView; the page scrolls the
// thread to the newest message, so stub it for every test here.
window.HTMLElement.prototype.scrollIntoView = vi.fn();

const mockUser = { id: 'user-2', displayName: 'Tanvir', email: 'tanvir@example.com' };

const mockGetBooking = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockGetMessages = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockSendMessage = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockMarkRead = vi.fn<(...args: unknown[]) => Promise<unknown>>();

vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    bookingsApi: {
      get: (...args: unknown[]) => mockGetBooking(...args),
    },
    messagesApi: {
      get: (...args: unknown[]) => mockGetMessages(...args),
      send: (...args: unknown[]) => mockSendMessage(...args),
      markRead: (...args: unknown[]) => mockMarkRead(...args),
    },
  };
});

vi.mock('../lib/auth', () => ({
  useAuth: () => ({ user: mockUser }),
}));

function makeBooking(): Booking {
  return {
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
    status: 'APPROVED',
    requestMessage: 'Need it for the weekend.',
    approvedAt: '2026-12-13T01:00:00.000Z',
    cancelledAt: null,
    completedAt: null,
    returnedAt: null,
    createdAt: '2026-12-13T00:00:00.000Z',
    updatedAt: '2026-12-13T00:00:00.000Z',
  };
}

function makeMessage(overrides: Partial<Message> = {}): Message {
  return {
    id: 'message-1',
    conversationId: 'conversation-1',
    senderId: 'owner-1',
    senderDisplayName: 'Ayesha',
    body: 'Tomorrow after 5pm works for me.',
    readAt: null,
    createdAt: '2026-12-13T02:00:00.000Z',
    ...overrides,
  };
}

function renderPage(): void {
  render(
    <MemoryRouter initialEntries={['/bookings/booking-1/messages']}>
      <Routes>
        <Route path="/bookings/:id/messages" element={<MessagesPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('MessagesPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetBooking.mockResolvedValue(makeBooking());
    mockGetMessages.mockResolvedValue({ conversationId: 'conversation-1', messages: [] });
    mockMarkRead.mockResolvedValue({ marked: 0 });
  });

  it('shows an empty state when the thread has no messages', async () => {
    renderPage();
    expect(
      await screen.findByText('No messages yet. Say hello to arrange the handover.'),
    ).toBeTruthy();
  });

  it('renders message bodies as plain text, never as HTML', async () => {
    const dangerous = '<script>alert(1)</script> and <b>bold</b>';
    mockGetMessages.mockResolvedValue({
      conversationId: 'conversation-1',
      messages: [makeMessage({ body: dangerous })],
    });
    const { container } = render(
      <MemoryRouter initialEntries={['/bookings/booking-1/messages']}>
        <Routes>
          <Route path="/bookings/:id/messages" element={<MessagesPage />} />
        </Routes>
      </MemoryRouter>,
    );
    // The literal text is visible…
    expect(await screen.findByText(dangerous)).toBeTruthy();
    // …but no script or bold element was created from it.
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('b')).toBeNull();
  });

  it('sends a message and appends it to the thread', async () => {
    mockGetMessages.mockResolvedValue({
      conversationId: 'conversation-1',
      messages: [makeMessage()],
    });
    mockSendMessage.mockResolvedValue(
      makeMessage({
        id: 'message-2',
        senderId: 'user-2',
        senderDisplayName: 'Tanvir',
        body: 'Perfect, see you then.',
        readAt: null,
      }),
    );
    renderPage();
    expect(await screen.findByText('Tomorrow after 5pm works for me.')).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText('Write a message…'), {
      target: { value: 'Perfect, see you then.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => {
      expect(mockSendMessage).toHaveBeenCalledWith('booking-1', 'Perfect, see you then.');
    });
    expect(await screen.findByText('Perfect, see you then.')).toBeTruthy();
    expect(screen.getByPlaceholderText('Write a message…')).toHaveValue('');
  });

  it('loads earlier messages on demand and keeps them in order', async () => {
    const latest = makeMessage({ id: 'message-2', body: 'See you tomorrow.' });
    const older = makeMessage({ id: 'message-1', body: 'Tomorrow after 5pm works for me.' });
    mockGetMessages
      .mockResolvedValueOnce({
        conversationId: 'conversation-1',
        messages: [latest],
        hasMore: true,
        oldestId: 'message-2',
        newestId: 'message-2',
      })
      .mockResolvedValueOnce({
        conversationId: 'conversation-1',
        messages: [older],
        hasMore: false,
        oldestId: 'message-1',
        newestId: 'message-1',
      });
    renderPage();
    await waitFor(() => expect(screen.getByText('See you tomorrow.')).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Load earlier messages' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Load earlier messages' }));
    await waitFor(() =>
      expect(mockGetMessages).toHaveBeenCalledWith('booking-1', { before: 'message-2' }),
    );
    await waitFor(() => expect(screen.getByText('Tomorrow after 5pm works for me.')).toBeTruthy());
    // The older message is first; the button is gone (no more).
    const bodies = screen.getAllByText(/Tomorrow|See you/);
    expect(bodies[0]?.textContent).toContain('Tomorrow after 5pm');
    expect(screen.queryByRole('button', { name: 'Load earlier messages' })).toBeNull();
  });

  it('shows the send error when sending fails', async () => {
    const { ApiError } = await import('../lib/api');
    mockSendMessage.mockRejectedValue(new ApiError(429, 'RATE_LIMITED', 'Too many messages.'));
    renderPage();
    expect(
      await screen.findByText('No messages yet. Say hello to arrange the handover.'),
    ).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText('Write a message…'), {
      target: { value: 'Hello?' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Too many messages.')).toBeTruthy();
  });

  it('marks the other participant’s unread messages read while the view is open', async () => {
    mockGetMessages.mockResolvedValue({
      conversationId: 'conversation-1',
      messages: [makeMessage({ readAt: null })],
    });
    renderPage();
    await waitFor(() => {
      expect(mockMarkRead).toHaveBeenCalledWith('booking-1');
    });
  });
});
