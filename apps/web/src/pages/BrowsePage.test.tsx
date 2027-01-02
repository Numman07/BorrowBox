import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import BrowsePage from './BrowsePage';
import type * as ApiModule from '../lib/api';
import type { Listing } from '../lib/api';

const mockSearch = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockListCategories = vi.fn<(...args: unknown[]) => Promise<unknown>>();

vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    listingsApi: {
      search: (...args: unknown[]) => mockSearch(...args),
      listCategories: (...args: unknown[]) => mockListCategories(...args),
    },
  };
});

vi.mock('../lib/auth', () => ({
  useAuth: () => ({ user: null }),
}));

const LISTING: Listing = {
  id: 'listing-1',
  slug: 'test-camera',
  title: 'Test Camera',
  description: 'A camera for testing.',
  condition: 'GOOD',
  lendingMode: 'FREE',
  optionalFee: null,
  depositAmount: null,
  feeCurrency: 'BDT',
  brand: null,
  model: null,
  includedAccessories: null,
  pickupArea: 'Dhanmondi, Dhaka',
  rules: null,
  status: 'PUBLISHED',
  publishedAt: '2026-12-13T00:00:00.000Z',
  createdAt: '2026-12-13T00:00:00.000Z',
  updatedAt: '2026-12-13T00:00:00.000Z',
  category: { id: 'cat-1', name: 'Photography', slug: 'photography', parentId: null },
  owner: {
    id: 'user-1',
    displayName: 'Ayesha',
    approximateArea: 'Dhanmondi',
    avatarUrl: null,
    idVerified: true,
  },
  images: [],
};

describe('BrowsePage', () => {
  beforeEach(() => {
    mockSearch.mockReset();
    mockListCategories.mockReset();
    mockListCategories.mockResolvedValue({
      categories: [{ id: 'cat-1', name: 'Photography', slug: 'photography', parentId: null }],
    });
    mockSearch.mockResolvedValue({
      items: [LISTING],
      page: 1,
      limit: 10,
      total: 1,
      totalPages: 1,
    });
  });

  function renderPage(initialEntries: string[] = ['/browse']): void {
    render(
      <MemoryRouter initialEntries={initialEntries}>
        <BrowsePage />
      </MemoryRouter>,
    );
  }

  it('shows search results and the result count', async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByText('Test Camera')).toBeInTheDocument();
    });
    expect(screen.getByText('1 listing')).toBeInTheDocument();
    expect(mockSearch).toHaveBeenCalledWith(
      expect.objectContaining({ sort: 'newest', page: 1, limit: 10 }),
    );
  });

  it('typing a search term re-searches with q', async () => {
    const user = userEvent.setup();
    renderPage();
    await waitFor(() => {
      expect(screen.getByText('Test Camera')).toBeInTheDocument();
    });
    await user.type(screen.getByLabelText('Search'), 'camera');
    await waitFor(() => {
      expect(mockSearch).toHaveBeenCalledWith(expect.objectContaining({ q: 'camera' }));
    });
  });

  it('shows the empty state and offers to clear filters', async () => {
    mockSearch.mockResolvedValue({ items: [], page: 1, limit: 10, total: 0, totalPages: 0 });
    renderPage(['/browse?q=zzzznothing']);
    await waitFor(() => {
      expect(screen.getByText('No listings match your search')).toBeInTheDocument();
    });
    // One in the filter form, one in the empty state.
    expect(screen.getAllByRole('button', { name: 'Clear filters' }).length).toBe(2);
  });

  it('shows an error when the search fails', async () => {
    mockSearch.mockRejectedValue(new Error('network down'));
    renderPage();
    await waitFor(() => {
      expect(screen.getByText('Could not load listings.')).toBeInTheDocument();
    });
  });
});
