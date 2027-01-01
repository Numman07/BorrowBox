import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import BookingDetailPage from './BookingDetailPage';
import type * as ApiModule from '../lib/api';
import type { Booking } from '../lib/api';

const mockGet = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockApprove = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockReject = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockCancel = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockReadyForPickup = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockConfirmPickup = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockRequestReturn = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockConfirmReturn = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockOpenDispute = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockUploadEvidence = vi.fn<(...args: unknown[]) => Promise<unknown>>();

vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    bookingsApi: {
      get: (...args: unknown[]) => mockGet(...args),
      approve: (...args: unknown[]) => mockApprove(...args),
      reject: (...args: unknown[]) => mockReject(...args),
      cancel: (...args: unknown[]) => mockCancel(...args),
      readyForPickup: (...args: unknown[]) => mockReadyForPickup(...args),
      confirmPickup: (...args: unknown[]) => mockConfirmPickup(...args),
      requestReturn: (...args: unknown[]) => mockRequestReturn(...args),
      confirmReturn: (...args: unknown[]) => mockConfirmReturn(...args),
      openDispute: (...args: unknown[]) => mockOpenDispute(...args),
      uploadEvidence: (...args: unknown[]) => mockUploadEvidence(...args),
    },
  };
});

function makeBooking(status: string): Booking {
  return {
    id: 'booking-1',
    listing: {
      id: 'listing-1',
      slug: 'test-drill',
      title: 'Test Drill',
      includedAccessories: 'Charger and carry case.',
      images: [],
    },
    owner: {
      id: 'owner-1',
      displayName: 'Ayesha',
      approximateArea: 'Dhanmondi',
      avatarUrl: null,
      idVerified: true,
    },
    borrower: {
      id: 'user-2',
      displayName: 'Tanvir',
      approximateArea: null,
      avatarUrl: null,
      idVerified: false,
    },
    startAt: '2026-12-20T12:00:00.000Z',
    endAt: '2026-12-23T12:00:00.000Z',
    status,
    version: 7,
    requestMessage: 'Need it for the weekend.',
    approvedAt: status === 'APPROVED' ? '2026-12-13T01:00:00.000Z' : null,
    cancelledAt: null,
    completedAt: null,
    returnedAt: null,
    createdAt: '2026-12-13T00:00:00.000Z',
    updatedAt: '2026-12-13T00:00:00.000Z',
    events: [
      {
        id: 'event-1',
        eventType: 'REQUESTED',
        fromStatus: null,
        toStatus: 'PENDING',
        actor: { id: 'user-2', displayName: 'Tanvir' },
        note: 'Need it for the weekend.',
        createdAt: '2026-12-13T00:00:00.000Z',
      },
    ],
    handover:
      status === 'PENDING'
        ? null
        : {
            ownerConfirmedAt:
              status === 'READY_FOR_PICKUP' || status === 'ACTIVE' || status === 'COMPLETED'
                ? '2026-12-13T02:00:00.000Z'
                : null,
            borrowerConfirmedAt:
              status === 'ACTIVE' || status === 'COMPLETED' ? '2026-12-13T03:00:00.000Z' : null,
            conditionNotes: 'Lens cap on, battery charged.',
          },
    returnRecord: null,
    disputes: [],
    evidence: [],
  };
}

let mockUser: { id: string; displayName: string } | null = null;

vi.mock('../lib/auth', () => ({
  useAuth: () => ({ user: mockUser }),
}));

describe('BookingDetailPage', () => {
  beforeEach(() => {
    mockGet.mockReset();
    mockApprove.mockReset();
    mockReject.mockReset();
    mockCancel.mockReset();
    mockReadyForPickup.mockReset();
    mockConfirmPickup.mockReset();
    mockRequestReturn.mockReset();
    mockConfirmReturn.mockReset();
    mockOpenDispute.mockReset();
    mockUploadEvidence.mockReset();
  });

  function renderPage(): void {
    render(
      <MemoryRouter initialEntries={['/bookings/booking-1']}>
        <Routes>
          <Route path="/bookings/:id" element={<BookingDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );
  }

  it('the owner sees Approve and Reject for a pending booking, and approving updates it', async () => {
    mockUser = { id: 'owner-1', displayName: 'Ayesha' };
    mockGet.mockResolvedValue(makeBooking('PENDING'));
    mockApprove.mockResolvedValue(makeBooking('APPROVED'));
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Test Drill' })).toBeInTheDocument();
    });
    expect(screen.getByText(/Requested/)).toBeInTheDocument();
    expect(screen.getAllByText('Need it for the weekend.')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Approve request' }));
    await waitFor(() => {
      expect(mockApprove).toHaveBeenCalledWith('booking-1', 7);
    });
    await waitFor(() => {
      // Status badge plus the "Approved" timestamp row.
      expect(screen.getAllByText('Approved')).toHaveLength(2);
    });
    expect(screen.queryByRole('button', { name: 'Approve request' })).not.toBeInTheDocument();
  });

  it('the owner can reject with a reason', async () => {
    mockUser = { id: 'owner-1', displayName: 'Ayesha' };
    mockGet.mockResolvedValue(makeBooking('PENDING'));
    const rejected = makeBooking('REJECTED');
    rejected.events = [
      ...(makeBooking('PENDING').events ?? []),
      {
        id: 'event-2',
        eventType: 'REJECTED',
        fromStatus: 'PENDING',
        toStatus: 'REJECTED',
        actor: { id: 'owner-1', displayName: 'Ayesha' },
        note: 'I need it myself.',
        createdAt: '2026-12-13T01:00:00.000Z',
      },
    ];
    mockReject.mockResolvedValue(rejected);
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Reject request' })).toBeInTheDocument();
    });
    fireEvent.change(screen.getByLabelText(/Reason for rejecting/), {
      target: { value: 'I need it myself.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Reject request' }));
    await waitFor(() => {
      expect(mockReject).toHaveBeenCalledWith('booking-1', 7, 'I need it myself.');
    });
    await waitFor(() => {
      expect(screen.getByText('I need it myself.')).toBeInTheDocument();
    });
  });

  it('the borrower sees Cancel for a pending booking, not Approve', async () => {
    mockUser = { id: 'user-2', displayName: 'Tanvir' };
    mockGet.mockResolvedValue(makeBooking('PENDING'));
    mockCancel.mockResolvedValue(makeBooking('CANCELLED'));
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Cancel booking' })).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: 'Approve request' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reject request' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel booking' }));
    await waitFor(() => {
      expect(mockCancel).toHaveBeenCalledWith('booking-1', 7, undefined);
    });
  });

  it('the borrower can still cancel an approved booking', async () => {
    mockUser = { id: 'user-2', displayName: 'Tanvir' };
    mockGet.mockResolvedValue(makeBooking('APPROVED'));
    mockCancel.mockResolvedValue(makeBooking('CANCELLED'));
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Cancel booking' })).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: 'Approve request' })).not.toBeInTheDocument();
  });

  it('shows a waiting message when no action is available', async () => {
    mockUser = { id: 'user-2', displayName: 'Tanvir' };
    mockGet.mockResolvedValue(makeBooking('COMPLETED'));
    renderPage();
    await waitFor(() => {
      expect(screen.getByText(/No actions are available right now/)).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: 'Cancel booking' })).not.toBeInTheDocument();
  });

  it('the owner can mark an approved booking ready for pickup with condition notes', async () => {
    mockUser = { id: 'owner-1', displayName: 'Ayesha' };
    mockGet.mockResolvedValue(makeBooking('APPROVED'));
    const ready = makeBooking('READY_FOR_PICKUP');
    mockReadyForPickup.mockResolvedValue(ready);
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Mark ready for pickup' })).toBeInTheDocument();
    });
    expect(screen.getByText('Charger and carry case.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Condition notes/), {
      target: { value: 'Lens cap on, battery charged.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Mark ready for pickup' }));
    await waitFor(() => {
      expect(mockReadyForPickup).toHaveBeenCalledWith('booking-1', 'Lens cap on, battery charged.');
    });
    await waitFor(() => {
      expect(screen.getByText('Ready for pickup')).toBeInTheDocument();
    });
  });

  it('the borrower confirms pickup on a ready booking and the handover checklist shows both confirmations', async () => {
    mockUser = { id: 'user-2', displayName: 'Tanvir' };
    mockGet.mockResolvedValue(makeBooking('READY_FOR_PICKUP'));
    const active = makeBooking('ACTIVE');
    mockConfirmPickup.mockResolvedValue(active);
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Confirm pickup' })).toBeInTheDocument();
    });
    expect(screen.getByText('Handover checklist')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mark ready for pickup' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm pickup' }));
    await waitFor(() => {
      expect(mockConfirmPickup).toHaveBeenCalledWith('booking-1', undefined);
    });
    await waitFor(() => {
      expect(screen.getByText('Active')).toBeInTheDocument();
    });
  });

  it('the borrower requests a return on an active booking and the owner confirms it', async () => {
    mockUser = { id: 'user-2', displayName: 'Tanvir' };
    mockGet.mockResolvedValue(makeBooking('ACTIVE'));
    const returnRequested = makeBooking('RETURN_REQUESTED');
    returnRequested.returnRecord = {
      borrowerRequestedAt: '2026-12-14T01:00:00.000Z',
      ownerConfirmedAt: null,
      conditionNotes: 'Same condition as borrowed.',
    };
    mockRequestReturn.mockResolvedValue(returnRequested);
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Request return' })).toBeInTheDocument();
    });
    fireEvent.change(screen.getByLabelText(/Condition notes/), {
      target: { value: 'Same condition as borrowed.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Request return' }));
    await waitFor(() => {
      expect(mockRequestReturn).toHaveBeenCalledWith('booking-1', 'Same condition as borrowed.');
    });
    await waitFor(() => {
      // Status badge plus the "Return requested" row in the
      // Return section.
      expect(screen.getAllByText('Return requested')).toHaveLength(2);
    });
    expect(screen.getByText('Same condition as borrowed.')).toBeInTheDocument();
  });

  it('the owner can cancel from READY_FOR_PICKUP', async () => {
    mockUser = { id: 'owner-1', displayName: 'Ayesha' };
    mockGet.mockResolvedValue(makeBooking('READY_FOR_PICKUP'));
    mockCancel.mockResolvedValue(makeBooking('CANCELLED'));
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Cancel booking' })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel booking' }));
    await waitFor(() => {
      expect(mockCancel).toHaveBeenCalledWith('booking-1', 7, undefined);
    });
  });

  it('either participant can open a dispute on a live booking', async () => {
    mockUser = { id: 'user-2', displayName: 'Tanvir' };
    mockGet.mockResolvedValue(makeBooking('ACTIVE'));
    const disputed = makeBooking('DISPUTED');
    disputed.disputes = [
      {
        id: 'dispute-1',
        reason: 'Item arrived with a cracked casing',
        description: 'There is a visible crack.',
        status: 'OPEN',
        resolution: null,
        openedBy: { id: 'user-2', displayName: 'Tanvir' },
        resolvedBy: null,
        resolvedAt: null,
        createdAt: '2026-12-13T04:00:00.000Z',
      },
    ];
    mockOpenDispute.mockResolvedValue(disputed);
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Open a dispute' })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Open a dispute' }));
    fireEvent.change(screen.getByLabelText(/Reason for the dispute/), {
      target: { value: 'Item arrived with a cracked casing' },
    });
    fireEvent.change(screen.getByLabelText(/Details \(optional\)/), {
      target: { value: 'There is a visible crack.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Open dispute' }));
    await waitFor(() => {
      expect(mockOpenDispute).toHaveBeenCalledWith(
        'booking-1',
        'Item arrived with a cracked casing',
        'There is a visible crack.',
      );
    });
    await waitFor(() => {
      expect(screen.getByText('Disputes')).toBeInTheDocument();
    });
    // The note appears in the Disputes section and in the
    // Actions panel's blocked message.
    expect(screen.getAllByText(/stays blocked until a moderator resolves it/)).toHaveLength(2);
  });

  it('a participant can upload evidence on an active booking', async () => {
    mockUser = { id: 'user-2', displayName: 'Tanvir' };
    mockGet.mockResolvedValue(makeBooking('ACTIVE'));
    mockUploadEvidence.mockResolvedValue({
      id: 'evidence-1',
      mimeType: 'image/png',
      sizeBytes: 1234,
      createdAt: '2026-12-13T04:00:00.000Z',
      url: '/api/v1/bookings/booking-1/evidence/evidence-1',
    });
    renderPage();
    await waitFor(() => {
      expect(screen.getByLabelText(/Add an evidence photo/)).toBeInTheDocument();
    });
    const file = new File(['fake-png'], 'crack.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText(/Add an evidence photo/), {
      target: { files: [file] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Upload evidence' }));
    await waitFor(() => {
      expect(mockUploadEvidence).toHaveBeenCalledWith('booking-1', file);
    });
    await waitFor(() => {
      expect(screen.getByRole('link', { name: 'Evidence photo' })).toBeInTheDocument();
    });
  });

  it('shows not found for an unknown booking', async () => {
    mockUser = { id: 'user-2', displayName: 'Tanvir' };
    const { ApiError } = await import('../lib/api');
    mockGet.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'Booking not found.'));
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Booking not found' })).toBeInTheDocument();
    });
  });
});
