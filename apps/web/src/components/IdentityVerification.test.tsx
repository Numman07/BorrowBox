import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import IdentityVerificationSection, { IdentityReminder } from './IdentityVerification';
import type { MyIdentityStatus } from '../lib/api';
import type * as ApiModule from '../lib/api';

vi.mock('../lib/auth', () => ({
  useAuth: () => ({
    user: { id: 'u1', emailVerified: true, idVerified: false },
    refreshUser: vi.fn().mockResolvedValue(undefined),
  }),
}));

const mockGetMine = vi.fn<(...args: unknown[]) => Promise<MyIdentityStatus>>();

vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    identityApi: {
      ...actual.identityApi,
      getMine: (...args: unknown[]) => mockGetMine(...args),
      submit: vi.fn(),
    },
  };
});

const getMine = mockGetMine;

function status(partial: Partial<MyIdentityStatus>): MyIdentityStatus {
  return {
    status: 'NOT_SUBMITTED',
    submittedAt: null,
    reviewedAt: null,
    rejectionReason: null,
    ...partial,
  };
}

describe('IdentityVerificationSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
  });

  it('not submitted: explains borrowing needs ID, listing does not', async () => {
    getMine.mockResolvedValue(status({}));
    render(<IdentityVerificationSection />);
    expect(await screen.findByText('ID: not verified')).toBeInTheDocument();
    expect(screen.getByText(/Listing your own items does not need this/)).toBeInTheDocument();
    expect(screen.getAllByText('Front of your NID card').length).toBeGreaterThan(0);
  });

  it('pending: shows waiting state', async () => {
    getMine.mockResolvedValue(status({ status: 'PENDING', submittedAt: '2027-01-02T00:00:00Z' }));
    render(<IdentityVerificationSection />);
    expect(await screen.findByText('Waiting for review')).toBeInTheDocument();
  });

  it('rejected: shows the reason and allows resubmit', async () => {
    getMine.mockResolvedValue(status({ status: 'REJECTED', rejectionReason: 'Photo is blurry.' }));
    render(<IdentityVerificationSection />);
    expect(await screen.findByText(/Photo is blurry/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send for verification' })).toBeInTheDocument();
  });

  it('approved: green verified badge, no upload form', async () => {
    getMine.mockResolvedValue(status({ status: 'APPROVED' }));
    render(<IdentityVerificationSection />);
    expect(await screen.findByText('ID verified')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send for verification' })).not.toBeInTheDocument();
  });
});

describe('IdentityReminder', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
  });

  it('reminds unverified members without blocking, linking to profile', async () => {
    getMine.mockResolvedValue(status({}));
    render(
      <MemoryRouter>
        <IdentityReminder />
      </MemoryRouter>,
    );
    expect(await screen.findByText(/Verify your ID to borrow items/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Verify now' })).toHaveAttribute(
      'href',
      '/profile#identity-verification',
    );
    expect(
      screen.getByRole('button', { name: 'Dismiss ID verification reminder' }),
    ).toBeInTheDocument();
  });

  it('stays hidden once approved', async () => {
    getMine.mockResolvedValue(status({ status: 'APPROVED' }));
    const { container } = render(
      <MemoryRouter>
        <IdentityReminder />
      </MemoryRouter>,
    );
    await vi.waitFor(() => expect(getMine).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });
});
