import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import RegisterPage from './RegisterPage';
import { ApiError } from '../lib/api';

const mockRegister = vi.fn();
const mockRefreshUser = vi.fn();
const mockGetMe = vi.fn<() => Promise<unknown>>();

vi.mock('../lib/auth', () => ({
  useAuth: () => ({ user: null, register: mockRegister, refreshUser: mockRefreshUser }),
}));

// Only the pieces RegisterPage and ResendVerification use, with a
// stand-in ApiError carrying the same shape the page checks.
vi.mock('../lib/api', () => {
  class MockApiError extends Error {
    readonly status: number;
    readonly code: string;
    readonly details: { field: string; message: string }[];

    constructor(
      status: number,
      code: string,
      message: string,
      details: { field: string; message: string }[] = [],
    ) {
      super(message);
      this.name = 'ApiError';
      this.status = status;
      this.code = code;
      this.details = details;
    }
  }
  return {
    ApiError: MockApiError,
    usersApi: { getMe: () => mockGetMe() },
    authApi: { resendVerification: () => Promise.resolve() },
  };
});

function privateUser(emailVerified: boolean): Record<string, unknown> {
  return {
    id: 'user-1',
    displayName: 'Ayesha Test',
    email: 'ayesha@borrowbox.local',
    emailVerified,
    role: 'USER',
    status: 'ACTIVE',
    createdAt: '2027-01-01T00:00:00.000Z',
    profile: {
      bio: null,
      approximateArea: null,
      preferredContact: 'IN_APP',
      timezone: 'Asia/Dhaka',
      avatarUrl: null,
    },
  };
}

describe('RegisterPage', () => {
  beforeEach(() => {
    mockRegister.mockReset();
    mockRefreshUser.mockReset();
    mockRefreshUser.mockResolvedValue(undefined);
    mockGetMe.mockReset();
    // Default: still unverified, so the waiting screen stays put.
    mockGetMe.mockResolvedValue(privateUser(false));
  });

  function renderPage(): void {
    render(
      <MemoryRouter initialEntries={['/register']}>
        <Routes>
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/browse" element={<h1>Browse listings</h1>} />
        </Routes>
      </MemoryRouter>,
    );
  }

  async function fillAndSubmit(user: ReturnType<typeof userEvent.setup>): Promise<void> {
    await user.type(screen.getByLabelText('Display name'), 'Ayesha Test');
    await user.type(screen.getByLabelText('Email'), 'ayesha@borrowbox.local');
    await user.type(screen.getByLabelText(/Password/), 'TestPassword123!');
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Create account' }));
  }

  it('submits the form with the entered values', async () => {
    mockRegister.mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByLabelText('Display name'), 'Ayesha Test');
    await user.type(screen.getByLabelText('Email'), 'ayesha@borrowbox.local');
    await user.type(screen.getByLabelText(/Password/), 'TestPassword123!');
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Check your email' })).toBeInTheDocument();
    });
    expect(screen.getByText('ayesha@borrowbox.local')).toBeInTheDocument();
    expect(screen.getByText(/spam/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send the email again' })).toBeInTheDocument();
    expect(screen.getByText(/Waiting for you to tap the link/)).toBeInTheDocument();
    expect(screen.getByText(/We have emailed you a verification link/)).toBeInTheDocument();
    await waitFor(() => {
      expect(mockRegister).toHaveBeenCalledWith({
        displayName: 'Ayesha Test',
        email: 'ayesha@borrowbox.local',
        password: 'TestPassword123!',
        acceptTerms: true,
      });
    });
  });

  it('shows field errors returned by the API', async () => {
    mockRegister.mockRejectedValue(
      new ApiError(400, 'VALIDATION_ERROR', 'Please correct the highlighted fields.', [
        { field: 'password', message: 'Password must be at least 12 characters.' },
        { field: 'acceptTerms', message: 'You must accept the Terms and Privacy Policy.' },
      ]),
    );
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByLabelText('Display name'), 'Ayesha Test');
    await user.type(screen.getByLabelText('Email'), 'ayesha@borrowbox.local');
    await user.type(screen.getByLabelText(/Password/), 'short');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => {
      expect(screen.getByText('Password must be at least 12 characters.')).toBeInTheDocument();
      expect(screen.getByText('You must accept the Terms and Privacy Policy.')).toBeInTheDocument();
    });
    expect(mockRegister).toHaveBeenCalled();
  });

  it('shows a general error when the API fails without field details', async () => {
    mockRegister.mockRejectedValue(
      new ApiError(
        409,
        'REGISTRATION_FAILED',
        'Could not create account. If you already have an account, log in or reset your password.',
      ),
    );
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByLabelText('Display name'), 'Ayesha Test');
    await user.type(screen.getByLabelText('Email'), 'ayesha@borrowbox.local');
    await user.type(screen.getByLabelText(/Password/), 'TestPassword123!');
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => {
      expect(
        screen.getByText(
          'Could not create account. If you already have an account, log in or reset your password.',
        ),
      ).toBeInTheDocument();
    });
  });

  it('opens Browse by itself once the email is verified', async () => {
    mockRegister.mockResolvedValue(undefined);
    mockGetMe.mockResolvedValue(privateUser(true));
    const user = userEvent.setup();
    renderPage();
    await fillAndSubmit(user);
    // No click after registering: polling sees the verified email
    // (tapped in another tab or on the phone) and redirects.
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Browse listings' })).toBeInTheDocument();
    });
    expect(mockRefreshUser).toHaveBeenCalled();
  });

  it('says plainly when the session has expired while waiting', async () => {
    mockRegister.mockResolvedValue(undefined);
    mockGetMe.mockRejectedValue(new ApiError(401, 'UNAUTHENTICATED', 'Please log in.'));
    const user = userEvent.setup();
    renderPage();
    await fillAndSubmit(user);
    await waitFor(() => {
      expect(screen.getByText(/You have been logged out/)).toBeInTheDocument();
    });
    expect(screen.getByRole('link', { name: 'Log in' })).toBeInTheDocument();
    expect(screen.queryByText(/Waiting for you to tap the link/)).not.toBeInTheDocument();
  });
});
