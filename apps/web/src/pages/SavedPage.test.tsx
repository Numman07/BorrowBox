import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import SavedPage from './SavedPage';
import type * as ApiModule from '../lib/api';
import type { Listing } from '../lib/api';

const mockList = vi.fn<(...args: unknown[]) => Promise<unknown>>();

vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    savedApi: {
      list: (...args: unknown[]) => mockList(...args),
    },
  };
});

vi.mock('../lib/auth', () => ({
  useAuth: () => ({
    user: { id: 'user-1', displayName: 'Saver', email: 'saver@example.com', role: 'USER' },
  }),
}));

vi.mock('../lib/toast', () => ({
  showToast: vi.fn(),
}));

function makeListing(overrides: Partial<Listing> = {}): Listing {
  return {
    id: 'listing-1',
    slug: 'test-drill',
    title: 'Test Drill',
    description: 'A drill.',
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
    publishedAt: '2026-12-13T02:00:00.000Z',
    createdAt: '2026-12-13T02:00:00.000Z',
    updatedAt: '2026-12-13T02:00:00.000Z',
    category: { id: 'cat-1', name: 'Tools', slug: 'tools', parentId: null },
    owner: {
      id: 'user-2',
      displayName: 'Ayesha',
      approximateArea: 'Dhanmondi',
      avatarUrl: null,
      idVerified: true,
    },
    images: [],
    ...overrides,
  };
}

describe('SavedPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows the empty state when nothing is saved', async () => {
    mockList.mockResolvedValue({ items: [], total: 0, page: 1, limit: 20, totalPages: 1 });
    render(
      <MemoryRouter>
        <SavedPage />
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getByText('No saved items yet')).toBeTruthy());
    expect(screen.getByRole('link', { name: 'Browse listings' })).toBeTruthy();
  });

  it('lists saved items with their titles', async () => {
    mockList.mockResolvedValue({
      items: [makeListing()],
      total: 1,
      page: 1,
      limit: 20,
      totalPages: 1,
    });
    render(
      <MemoryRouter>
        <SavedPage />
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getByText('1 saved item')).toBeTruthy());
    expect(screen.getByText('Test Drill')).toBeTruthy();
  });

  it('shows an error when the list cannot load', async () => {
    mockList.mockRejectedValue(new Error('Network error'));
    render(
      <MemoryRouter>
        <SavedPage />
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getByText('Could not load your saved items.')).toBeTruthy());
  });
});
