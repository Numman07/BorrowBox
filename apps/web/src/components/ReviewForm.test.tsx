import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import ReviewForm from './ReviewForm';
import type * as ApiModule from '../lib/api';

const mockSubmit = vi.fn<(...args: unknown[]) => Promise<unknown>>();

vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    reviewsApi: {
      submit: (...args: unknown[]) => mockSubmit(...args),
    },
  };
});

function renderForm(): void {
  render(<ReviewForm bookingId="booking-1" />);
}

describe('ReviewForm', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSubmit.mockResolvedValue({
      id: 'review-1',
      bookingId: 'booking-1',
      reviewerId: 'user-1',
      reviewerDisplayName: 'Nusrat',
      revieweeId: 'user-2',
      rating: 5,
      comment: 'Great lender.',
      status: 'PENDING',
      createdAt: '2026-12-13T02:00:00.000Z',
    });
  });

  it('submits the chosen rating and comment', async () => {
    renderForm();
    fireEvent.change(screen.getByLabelText('Rating out of 5'), { target: { value: '4' } });
    fireEvent.change(screen.getByLabelText('Comment (optional)'), {
      target: { value: 'Great lender, item as described.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Submit review' }));
    await waitFor(() =>
      expect(mockSubmit).toHaveBeenCalledWith('booking-1', 4, 'Great lender, item as described.'),
    );
    await waitFor(() => expect(screen.getByText(/your review was submitted/i)).toBeTruthy());
  });

  it('submits without a comment when the comment is empty', async () => {
    renderForm();
    fireEvent.click(screen.getByRole('button', { name: 'Submit review' }));
    await waitFor(() => expect(mockSubmit).toHaveBeenCalledWith('booking-1', 5, undefined));
  });

  it('shows the duplicate-review message on a 409', async () => {
    const { ApiError } = await import('../lib/api');
    mockSubmit.mockRejectedValueOnce(new ApiError(409, 'REVIEW_ALREADY_EXISTS', 'Duplicate.'));
    renderForm();
    fireEvent.click(screen.getByRole('button', { name: 'Submit review' }));
    await waitFor(() =>
      expect(screen.getByText('You have already reviewed this booking.')).toBeTruthy(),
    );
  });
});
