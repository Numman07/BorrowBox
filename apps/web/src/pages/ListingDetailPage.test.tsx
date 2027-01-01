import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import ListingDetailPage from './ListingDetailPage';
import type * as ApiModule from '../lib/api';
import type { Listing } from '../lib/api';

const mockGetBySlug = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockGetAvailability = vi.fn<(...args: unknown[]) => Promise<unknown>>();

vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    listingsApi: {
      getBySlug: (...args: unknown[]) => mockGetBySlug(...args),
      getAvailability: (...args: unknown[]) => mockGetAvailability(...args),
    },
  };
});

const LISTING: Listing = {
  id: 'listing-1',
  slug: 'test-drill',
  title: 'Test Drill',
  description: 'A drill for testing.',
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
  category: { id: 'cat-1', name: 'Tools', slug: 'tools', parentId: null },
  owner: {
    id: 'owner-1',
    displayName: 'Ayesha',
    approximateArea: 'Dhanmondi',
    avatarUrl: null,
    idVerified: true,
  },
  images: [],
};

let mockUser: { id: string; displayName: string; emailVerified: boolean } | null = null;

vi.mock('../lib/auth', () => ({
  useAuth: () => ({ user: mockUser }),
}));

describe('ListingDetailPage', () => {
  beforeEach(() => {
    mockGetBySlug.mockReset();
    mockGetAvailability.mockReset();
    mockGetBySlug.mockResolvedValue(LISTING);
    mockGetAvailability.mockResolvedValue({ blocks: [], bookedRanges: [] });
  });

  function renderPage(): void {
    render(
      <MemoryRouter initialEntries={['/listings/test-drill']}>
        <Routes>
          <Route path="/listings/:slug" element={<ListingDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );
  }

  it('a logged-in non-owner sees the booking request form (Phase 5)', async () => {
    mockUser = { id: 'user-2', displayName: 'Tanvir', emailVerified: true };
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Test Drill' })).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: 'Send booking request' })).toBeInTheDocument();
    expect(screen.getByLabelText('Start date')).toBeInTheDocument();
    expect(screen.getByLabelText('End date')).toBeInTheDocument();
    expect(screen.queryByText(/Booking requests open in Phase 5\./)).not.toBeInTheDocument();
  });

  it('the owner sees the owner panel instead of the request button', async () => {
    mockUser = { id: 'owner-1', displayName: 'Ayesha', emailVerified: true };
    renderPage();
    await waitFor(() => {
      expect(screen.getByText('This is your listing.')).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: 'Send booking request' })).not.toBeInTheDocument();
  });

  it('a guest is sent to log in', async () => {
    mockUser = null;
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole('link', { name: 'Log in to request this item' })).toBeInTheDocument();
    });
  });
});
