import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import ListingCard from './ListingCard';
import type { Listing } from '../lib/api';
import type * as ApiModule from '../lib/api';

const mockSave = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockUser = { id: 'user-1', displayName: 'Saver', email: 'saver@example.com', role: 'USER' };

vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    savedApi: {
      save: (...args: unknown[]) => mockSave(...args),
      unsave: vi.fn(),
    },
  };
});

vi.mock('../lib/auth', () => ({
  useAuth: () => ({ user: mockUser }),
}));

vi.mock('../lib/toast', () => ({
  showToast: vi.fn(),
}));

const LISTING: Listing = {
  id: 'listing-1',
  slug: 'cycle-abc',
  title: 'CYCLE',
  description: 'A cycle.',
  condition: 'LIKE_NEW',
  lendingMode: 'FEE',
  optionalFee: '100',
  depositAmount: null,
  feeCurrency: 'BDT',
  brand: null,
  model: null,
  includedAccessories: null,
  pickupArea: 'badda',
  rules: null,
  status: 'PUBLISHED',
  publishedAt: null,
  createdAt: '2027-01-01T00:00:00.000Z',
  updatedAt: '2027-01-01T00:00:00.000Z',
  category: { id: 'cat-1', name: 'Sports & Outdoors', slug: 'sports-outdoors', parentId: null },
  owner: {
    id: 'owner-1',
    displayName: 'Rabiul',
    approximateArea: 'badda',
    avatarUrl: null,
    idVerified: true,
  },
  images: [],
};

function renderCard(): void {
  render(
    <MemoryRouter initialEntries={['/browse']}>
      <Routes>
        <Route path="/browse" element={<ListingCard listing={LISTING} showSave />} />
        <Route path="/listings/:slug" element={<p>Listing detail page</p>} />
        <Route path="/users/:id" element={<p>Owner profile page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('ListingCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSave.mockResolvedValue({ saved: true, listingId: 'listing-1' });
  });

  it('stretches the title link over the whole card', () => {
    renderCard();
    const link = screen.getByRole('link', { name: 'CYCLE' });
    expect(link.getAttribute('href')).toBe('/listings/cycle-abc');
    // The ::after overlay covers the card, so a click anywhere on
    // the card (image, price, area, empty space) lands on this
    // link in a real browser. jsdom has no layout or pseudo-element
    // hit testing, so the overlay classes are asserted directly
    // and navigation is exercised through the link itself below.
    expect(link.className).toContain('after:absolute');
    expect(link.className).toContain('after:inset-0');
    expect(link.closest('article')?.className).toContain('relative');
  });

  it('opens the listing when the card link is clicked', () => {
    renderCard();
    fireEvent.click(screen.getByRole('link', { name: 'CYCLE' }));
    expect(screen.getByText('Listing detail page')).toBeInTheDocument();
  });

  it('saves without opening the listing', async () => {
    renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mockSave).toHaveBeenCalledWith('listing-1'));
    expect(screen.queryByText('Listing detail page')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'CYCLE' })).toBeInTheDocument();
  });

  it('keeps the owner name as its own profile link', () => {
    renderCard();
    fireEvent.click(screen.getByRole('link', { name: 'Rabiul' }));
    expect(screen.getByText('Owner profile page')).toBeInTheDocument();
  });
});
