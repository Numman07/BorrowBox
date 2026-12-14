import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import SaveButton from './SaveButton';
import type * as ApiModule from '../lib/api';

const mockSave = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockUnsave = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockUser = { id: 'user-1', displayName: 'Saver', email: 'saver@example.com', role: 'USER' };

vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    savedApi: {
      save: (...args: unknown[]) => mockSave(...args),
      unsave: (...args: unknown[]) => mockUnsave(...args),
    },
  };
});

vi.mock('../lib/auth', () => ({
  useAuth: () => ({ user: mockUser }),
}));

vi.mock('../lib/toast', () => ({
  showToast: vi.fn(),
}));

function renderButton(initialSaved: boolean): void {
  render(
    <MemoryRouter>
      <SaveButton listingId="listing-1" listingTitle="Test Drill" initialSaved={initialSaved} />
    </MemoryRouter>,
  );
}

describe('SaveButton', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSave.mockResolvedValue({ saved: true, listingId: 'listing-1' });
    mockUnsave.mockResolvedValue({ saved: false, listingId: 'listing-1' });
  });

  it('saves an unsaved listing and announces the saved state', async () => {
    renderButton(false);
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(button);
    await waitFor(() => expect(mockSave).toHaveBeenCalledWith('listing-1'));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /saved/i }).getAttribute('aria-pressed')).toBe(
        'true',
      ),
    );
  });

  it('unsaves a saved listing', async () => {
    renderButton(true);
    fireEvent.click(screen.getByRole('button', { name: /saved/i }));
    await waitFor(() => expect(mockUnsave).toHaveBeenCalledWith('listing-1'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy());
  });

  it('reflects a saved state that arrives after mount', async () => {
    const { rerender } = render(
      <MemoryRouter>
        <SaveButton listingId="listing-1" listingTitle="Test Drill" initialSaved={false} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('button', { name: 'Save' }).getAttribute('aria-pressed')).toBe('false');
    rerender(
      <MemoryRouter>
        <SaveButton listingId="listing-1" listingTitle="Test Drill" initialSaved={true} />
      </MemoryRouter>,
    );
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /saved/i }).getAttribute('aria-pressed')).toBe(
        'true',
      ),
    );
  });

  it('shows the API message when saving fails', async () => {
    const { ApiError } = await import('../lib/api');
    mockSave.mockRejectedValueOnce(
      new ApiError(409, 'ACCOUNT_NOT_ACTIVE', 'Your account is not active.'),
    );
    renderButton(false);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.getByText('Your account is not active.')).toBeTruthy());
  });
});
