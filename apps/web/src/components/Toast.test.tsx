import { describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { showToast } from '../lib/toast';
import { ToastHost } from './Toast';

describe('Toast', () => {
  it('announces a toast in a polite live region', async () => {
    render(<ToastHost />);
    showToast('Listing published.');
    await waitFor(() => expect(screen.getByRole('status')).toBeTruthy());
    expect(screen.getByText('Listing published.')).toBeTruthy();
  });
});
