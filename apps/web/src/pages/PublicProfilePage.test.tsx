import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import PublicProfilePage from './PublicProfilePage';
import type * as ApiModule from '../lib/api';
import type { PublicReviews, PublicUser } from '../lib/api';

const mockGetPublic = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockListForUser = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockListPublicListings = vi.fn<(...args: unknown[]) => Promise<unknown>>();

vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    usersApi: {
      getPublic: (...args: unknown[]) => mockGetPublic(...args),
      listPublicListings: (...args: unknown[]) => mockListPublicListings(...args),
    },
    reviewsApi: {
      listForUser: (...args: unknown[]) => mockListForUser(...args),
    },
  };
});

vi.mock('../lib/auth', () => ({
  useAuth: () => ({ user: null }),
}));

function makeProfile(overrides: Partial<PublicUser> = {}): PublicUser {
  return {
    id: 'user-2',
    displayName: 'Ayesha',
    bio: null,
    approximateArea: 'Dhanmondi, Dhaka',
    avatarUrl: null,
    memberSince: '2026-12-01T00:00:00.000Z',
    idVerified: true,
    ...overrides,
  };
}

function makeReviews(overrides: Partial<PublicReviews> = {}): PublicReviews {
  return {
    userId: 'user-2',
    reviews: [
      {
        id: 'review-1',
        bookingId: 'booking-1',
        reviewerId: 'user-1',
        reviewerDisplayName: 'Nusrat',
        revieweeId: 'user-2',
        rating: 5,
        comment: 'Excellent lender.',
        status: 'APPROVED',
        createdAt: '2026-12-13T02:00:00.000Z',
      },
    ],
    reviewCount: 3,
    averageRating: 4,
    ...overrides,
  };
}

function renderPage(): void {
  render(
    <MemoryRouter initialEntries={['/users/user-2']}>
      <Routes>
        <Route path="/users/:id" element={<PublicProfilePage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('PublicProfilePage reviews', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetPublic.mockResolvedValue(makeProfile());
    mockListForUser.mockResolvedValue(makeReviews());
    mockListPublicListings.mockResolvedValue({
      items: [
        {
          id: 'listing-1',
          slug: 'power-drill',
          title: 'Power Drill',
          description: 'Cordless drill with two batteries.',
          condition: 'GOOD',
          lendingMode: 'FREE',
          optionalFee: null,
          depositAmount: null,
          feeCurrency: null,
          brand: null,
          model: null,
          includedAccessories: null,
          pickupArea: 'Dhanmondi, Dhaka',
          rules: null,
          status: 'PUBLISHED',
          publishedAt: '2026-12-10T02:00:00.000Z',
          createdAt: '2026-12-10T02:00:00.000Z',
          updatedAt: '2026-12-10T02:00:00.000Z',
          category: { id: 'cat-1', name: 'Tools', slug: 'tools' },
          owner: {
            id: 'user-2',
            displayName: 'Ayesha',
            approximateArea: null,
            avatarUrl: null,
            idVerified: false,
          },
          images: [],
        },
      ],
      page: 1,
      limit: 50,
      total: 1,
      totalPages: 1,
    });
  });

  it("shows the member's published listings", async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('Listings by Ayesha')).toBeTruthy());
    expect(screen.getByText('Power Drill')).toBeTruthy();
  });

  it('shows the average once there are at least 3 approved reviews', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('Reviews')).toBeTruthy());
    expect(screen.getByText(/4\.0 out of 5/)).toBeTruthy();
    expect(screen.getByText(/from 3 approved reviews/)).toBeTruthy();
    expect(screen.getByText('Excellent lender.')).toBeTruthy();
    expect(screen.getByText(/Nusrat/)).toBeTruthy();
  });

  it('shows the count but no average below 3 approved reviews', async () => {
    mockListForUser.mockResolvedValue(
      makeReviews({ reviewCount: 2, averageRating: null, reviews: [] }),
    );
    renderPage();
    await waitFor(() => expect(screen.getByText('Reviews')).toBeTruthy());
    expect(
      screen.getByText('2 approved reviews so far — an average appears once there are at least 3.'),
    ).toBeTruthy();
    expect(screen.queryByText(/out of 5/)).toBeNull();
  });

  it('shows "No reviews yet." when there are none', async () => {
    mockListForUser.mockResolvedValue(
      makeReviews({ reviewCount: 0, averageRating: null, reviews: [] }),
    );
    renderPage();
    await waitFor(() => expect(screen.getByText('Reviews')).toBeTruthy());
    expect(screen.getByText('No reviews yet.')).toBeTruthy();
  });

  it('still renders the profile when the reviews request fails', async () => {
    mockListForUser.mockRejectedValueOnce(new Error('Network error'));
    renderPage();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Ayesha' })).toBeTruthy());
    expect(screen.queryByText('Reviews')).toBeNull();
  });
});
