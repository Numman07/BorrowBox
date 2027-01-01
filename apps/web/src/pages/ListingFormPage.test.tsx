import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import ListingFormPage from './ListingFormPage';
import { ApiError } from '../lib/api';
import type * as ApiModule from '../lib/api';

const mockCreate = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockListCategories = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockUploadImage = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockPublish = vi.fn<(...args: unknown[]) => Promise<unknown>>();

vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    listingsApi: {
      create: (...args: unknown[]) => mockCreate(...args),
      listCategories: (...args: unknown[]) => mockListCategories(...args),
      getBySlug: vi.fn(),
      getAvailability: vi.fn(),
      uploadImage: (...args: unknown[]) => mockUploadImage(...args),
      publish: (...args: unknown[]) => mockPublish(...args),
    },
  };
});

vi.mock('../lib/auth', () => ({
  useAuth: () => ({
    user: { id: 'user-1', displayName: 'Ayesha' },
    loading: false,
  }),
}));

describe('ListingFormPage (create)', () => {
  beforeEach(() => {
    mockCreate.mockReset();
    mockListCategories.mockReset();
    mockListCategories.mockResolvedValue({
      categories: [{ id: 'cat-books', name: 'Books', slug: 'books', parentId: null }],
    });
    mockCreate.mockResolvedValue({ id: 'listing-1', slug: 'test-book' });
    mockUploadImage.mockReset();
    mockPublish.mockReset();
    mockPublish.mockResolvedValue({ id: 'listing-1', slug: 'test-book', status: 'PUBLISHED' });
  });

  function renderPage(): void {
    render(
      <MemoryRouter initialEntries={['/listings/new']}>
        <Routes>
          <Route path="/listings/new" element={<ListingFormPage />} />
          <Route path="/listings/:slug/edit" element={<div>Edit page</div>} />
          <Route path="/listings/:slug" element={<div>Listing page</div>} />
        </Routes>
      </MemoryRouter>,
    );
  }

  it('submits a free listing with the entered values', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByLabelText('Title'), 'Test Book');
    await user.type(screen.getByLabelText('Description'), 'A book for testing the listing form.');
    await user.selectOptions(screen.getByLabelText('Category'), 'cat-books');
    await user.type(screen.getByLabelText(/Pickup area/), 'Dhanmondi, Dhaka');
    await user.click(screen.getByRole('button', { name: 'Publish item' }));
    await waitFor(() => {
      expect(mockCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Test Book',
          description: 'A book for testing the listing form.',
          categoryId: 'cat-books',
          condition: 'GOOD',
          lendingMode: 'FREE',
          pickupArea: 'Dhanmondi, Dhaka',
        }),
      );
    });
    await waitFor(() => {
      expect(mockPublish).toHaveBeenCalledWith('listing-1');
      expect(screen.getByText('Listing page')).toBeInTheDocument();
    });
  });

  it('refuses a paid listing without a fee, client-side', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByLabelText('Title'), 'Test Camera');
    await user.type(screen.getByLabelText('Description'), 'A camera for testing.');
    await user.selectOptions(screen.getByLabelText('Category'), 'cat-books');
    await user.type(screen.getByLabelText(/Pickup area/), 'Dhanmondi, Dhaka');
    await user.click(screen.getByLabelText('Charge a fee per day'));
    await user.click(screen.getByRole('button', { name: 'Publish item' }));
    await waitFor(() => {
      expect(screen.getByText('A paid listing needs a fee greater than 0.')).toBeInTheDocument();
    });
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('shows API field errors', async () => {
    mockCreate.mockRejectedValue(
      new ApiError(400, 'VALIDATION_ERROR', 'Please correct the highlighted fields.', [
        { field: 'title', message: 'Title must be at least 5 characters.' },
      ]),
    );
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByLabelText('Title'), 'x');
    await user.type(screen.getByLabelText('Description'), 'A book for testing the listing form.');
    await user.selectOptions(screen.getByLabelText('Category'), 'cat-books');
    await user.type(screen.getByLabelText(/Pickup area/), 'Dhanmondi, Dhaka');
    await user.click(screen.getByRole('button', { name: 'Publish item' }));
    await waitFor(() => {
      expect(screen.getByText('Title must be at least 5 characters.')).toBeInTheDocument();
    });
  });
});
