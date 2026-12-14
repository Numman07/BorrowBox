import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ReportForm from './ReportForm';
import type * as ApiModule from '../lib/api';

const mockCreate = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockUser = {
  id: 'user-1',
  displayName: 'Reporter',
  email: 'reporter@example.com',
  role: 'USER',
};

vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    reportsApi: {
      create: (...args: unknown[]) => mockCreate(...args),
    },
  };
});

vi.mock('../lib/auth', () => ({
  useAuth: () => ({ user: mockUser }),
}));

vi.mock('../lib/toast', () => ({
  showToast: vi.fn(),
}));

function renderForm(): void {
  render(
    <MemoryRouter>
      <ReportForm targetType="LISTING" targetId="listing-1" targetLabel="listing" />
    </MemoryRouter>,
  );
}

describe('ReportForm', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCreate.mockResolvedValue({ id: 'report-1', status: 'OPEN' });
  });

  it('stays hidden behind a Report button until opened', () => {
    renderForm();
    expect(screen.queryByLabelText('Reason')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Report this listing' }));
    expect(screen.getByLabelText('Reason')).toBeTruthy();
    expect(screen.getByLabelText('What happened?')).toBeTruthy();
  });

  it('submits the reason and description, then confirms', async () => {
    renderForm();
    fireEvent.click(screen.getByRole('button', { name: 'Report this listing' }));
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'PROHIBITED_ITEM' } });
    fireEvent.change(screen.getByLabelText('What happened?'), {
      target: { value: 'This is a weapon, not a tool.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Submit report' }));
    await waitFor(() =>
      expect(mockCreate).toHaveBeenCalledWith({
        targetType: 'LISTING',
        targetId: 'listing-1',
        reason: 'PROHIBITED_ITEM',
        description: 'This is a weapon, not a tool.',
      }),
    );
    await waitFor(() => expect(screen.getByText(/Report submitted/i)).toBeTruthy());
  });

  it('does not submit with an empty description', () => {
    renderForm();
    fireEvent.click(screen.getByRole('button', { name: 'Report this listing' }));
    expect(screen.getByRole('button', { name: 'Submit report' }).hasAttribute('disabled')).toBe(
      true,
    );
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('shows the duplicate-report message on a 409', async () => {
    const { ApiError } = await import('../lib/api');
    mockCreate.mockRejectedValueOnce(
      new ApiError(409, 'REPORT_ALREADY_OPEN', 'You already have an open report.'),
    );
    renderForm();
    fireEvent.click(screen.getByRole('button', { name: 'Report this listing' }));
    fireEvent.change(screen.getByLabelText('What happened?'), {
      target: { value: 'Already reported this.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Submit report' }));
    await waitFor(() => expect(screen.getByText('You already have an open report.')).toBeTruthy());
  });
});
