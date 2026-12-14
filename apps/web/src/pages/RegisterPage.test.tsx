import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter } from 'react-router-dom';
import RegisterPage from './RegisterPage';
import { ApiError } from '../lib/api';

const mockRegister = vi.fn();

vi.mock('../lib/auth', () => ({
  useAuth: () => ({ user: null, register: mockRegister }),
}));

describe('RegisterPage', () => {
  beforeEach(() => {
    mockRegister.mockReset();
  });

  function renderPage(): void {
    render(
      <BrowserRouter>
        <RegisterPage />
      </BrowserRouter>,
    );
  }

  it('submits the form with the entered values', async () => {
    mockRegister.mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByLabelText('Display name'), 'Ayesha Test');
    await user.type(screen.getByLabelText('Email'), 'ayesha@borrowbox.local');
    await user.type(screen.getByLabelText(/Password/), 'TestPassword123456');
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => {
      expect(mockRegister).toHaveBeenCalledWith({
        displayName: 'Ayesha Test',
        email: 'ayesha@borrowbox.local',
        password: 'TestPassword123456',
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
      new ApiError(409, 'EMAIL_TAKEN', 'An account with this email already exists.'),
    );
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByLabelText('Display name'), 'Ayesha Test');
    await user.type(screen.getByLabelText('Email'), 'ayesha@borrowbox.local');
    await user.type(screen.getByLabelText(/Password/), 'TestPassword123456');
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => {
      expect(screen.getByText('An account with this email already exists.')).toBeInTheDocument();
    });
  });
});
