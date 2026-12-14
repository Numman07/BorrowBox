import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter } from 'react-router-dom';
import LoginPage from './LoginPage';
import { ApiError } from '../lib/api';

const mockLogin = vi.fn();

vi.mock('../lib/auth', () => ({
  useAuth: () => ({ user: null, login: mockLogin }),
}));

describe('LoginPage', () => {
  beforeEach(() => {
    mockLogin.mockReset();
  });

  function renderPage(): void {
    render(
      <BrowserRouter>
        <LoginPage />
      </BrowserRouter>,
    );
  }

  it('submits the email and password', async () => {
    mockLogin.mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByLabelText('Email'), 'ayesha@borrowbox.local');
    await user.type(screen.getByLabelText('Password'), 'TestPassword123456');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    await waitFor(() => {
      expect(mockLogin).toHaveBeenCalledWith('ayesha@borrowbox.local', 'TestPassword123456');
    });
  });

  it('shows the generic error on invalid credentials', async () => {
    mockLogin.mockRejectedValue(
      new ApiError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.'),
    );
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByLabelText('Email'), 'ayesha@borrowbox.local');
    await user.type(screen.getByLabelText('Password'), 'WrongPassword123456');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    await waitFor(() => {
      expect(screen.getByText('Invalid email or password.')).toBeInTheDocument();
    });
  });

  it('links to registration and password reset', () => {
    renderPage();
    expect(screen.getByRole('link', { name: 'Create an account' })).toHaveAttribute(
      'href',
      '/register',
    );
    expect(screen.getByRole('link', { name: 'Forgot your password?' })).toHaveAttribute(
      'href',
      '/forgot-password',
    );
  });
});
