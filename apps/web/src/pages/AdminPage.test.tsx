import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import AdminPage from './AdminPage';
import type * as ApiModule from '../lib/api';
import type { AdminDashboard, AdminDispute, AdminReport, AdminReview } from '../lib/api';

const mockUser = { id: 'admin-1', displayName: 'Admin', email: 'admin@example.com', role: 'ADMIN' };

const mockDashboard = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockListReports = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockUpdateReport = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockGetReportCase = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockListUsers = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockListListings = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockListDisputes = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockResolveDispute = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockGetDisputeCase = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockListPendingReviews = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockModerateReview = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockListCategories = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockListAuditLogs = vi.fn<(...args: unknown[]) => Promise<unknown>>();

vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    adminApi: {
      dashboard: (...args: unknown[]) => mockDashboard(...args),
      listReports: (...args: unknown[]) => mockListReports(...args),
      updateReport: (...args: unknown[]) => mockUpdateReport(...args),
      getReportCase: (...args: unknown[]) => mockGetReportCase(...args),
      listUsers: (...args: unknown[]) => mockListUsers(...args),
      listListings: (...args: unknown[]) => mockListListings(...args),
      listDisputes: (...args: unknown[]) => mockListDisputes(...args),
      resolveDispute: (...args: unknown[]) => mockResolveDispute(...args),
      getDisputeCase: (...args: unknown[]) => mockGetDisputeCase(...args),
      listPendingReviews: (...args: unknown[]) => mockListPendingReviews(...args),
      moderateReview: (...args: unknown[]) => mockModerateReview(...args),
      listCategories: (...args: unknown[]) => mockListCategories(...args),
      listAuditLogs: (...args: unknown[]) => mockListAuditLogs(...args),
    },
  };
});

vi.mock('../lib/auth', () => ({
  useAuth: () => ({ user: mockUser }),
}));

function makeDashboard(overrides: Partial<AdminDashboard> = {}): AdminDashboard {
  return {
    users: { total: 10, byStatus: { ACTIVE: 9, SUSPENDED: 1 }, moderators: 1, admins: 1 },
    listings: { total: 5, byStatus: { PUBLISHED: 5 } },
    bookings: { total: 3, byStatus: { COMPLETED: 3 } },
    reports: { open: 2, inReview: 0, total: 2 },
    disputes: { open: 1, inReview: 0, total: 1 },
    reviews: { pending: 1, total: 1 },
    recentReports: [
      {
        id: 'report-1',
        targetType: 'LISTING',
        reason: 'INACCURATE_LISTING',
        status: 'OPEN',
        createdAt: '2026-12-13T02:00:00.000Z',
      },
    ],
    recentDisputes: [
      {
        id: 'dispute-1',
        bookingId: 'booking-1',
        reason: 'Item arrived damaged',
        status: 'OPEN',
        createdAt: '2026-12-13T02:00:00.000Z',
      },
    ],
    analytics: {
      listingConversion: 0.8,
      activationRate: 0.6,
      requestConversionRate: 0.25,
      listingViews: 40,
      bookingRequests: 10,
      approvalRate: 0.75,
      completionRate: 0.6,
      cancellationRate: 0.1,
      disputeRate: null,
      repeatUsageRate: 0.4,
      medianTimeToFirstResponseHours: 5.5,
      medianSafetyResponseHours: null,
    },
    ...overrides,
  };
}

function makeReport(overrides: Partial<AdminReport> = {}): AdminReport {
  return {
    id: 'report-1',
    reporterId: 'user-2',
    reporterDisplayName: 'Tanvir',
    targetType: 'LISTING',
    targetId: 'listing-1',
    reason: 'INACCURATE_LISTING',
    description: 'The description does not match the item.',
    status: 'OPEN',
    assignedToId: null,
    createdAt: '2026-12-13T02:00:00.000Z',
    updatedAt: '2026-12-13T02:00:00.000Z',
    ...overrides,
  };
}

function makeDispute(overrides: Partial<AdminDispute> = {}): AdminDispute {
  return {
    id: 'dispute-1',
    bookingId: 'booking-1',
    listingTitle: 'Power Drill',
    openedByDisplayName: 'Nusrat',
    reason: 'Item arrived damaged',
    description: 'A crack on the side.',
    status: 'OPEN',
    resolution: null,
    resolvedAt: null,
    createdAt: '2026-12-13T02:00:00.000Z',
    ...overrides,
  };
}

function makeReview(overrides: Partial<AdminReview> = {}): AdminReview {
  return {
    id: 'review-1',
    bookingId: 'booking-1',
    listingTitle: 'Power Drill',
    reviewerDisplayName: 'Nusrat',
    revieweeDisplayName: 'Ayesha',
    rating: 5,
    comment: 'Excellent lender.',
    status: 'PENDING',
    createdAt: '2026-12-13T02:00:00.000Z',
    ...overrides,
  };
}

function renderPage(): void {
  render(
    <MemoryRouter initialEntries={['/admin']}>
      <Routes>
        <Route path="/admin" element={<AdminPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('AdminPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDashboard.mockResolvedValue(makeDashboard());
    mockListReports.mockResolvedValue({ items: [makeReport()], total: 1, page: 1, limit: 20 });
    mockListDisputes.mockResolvedValue({ items: [makeDispute()], total: 1, page: 1, limit: 20 });
    mockListPendingReviews.mockResolvedValue({
      items: [makeReview()],
      total: 1,
      page: 1,
      limit: 20,
    });
    mockListUsers.mockResolvedValue({ items: [], total: 0, page: 1, limit: 20 });
    mockListListings.mockResolvedValue({ items: [], total: 0, page: 1, limit: 20 });
    mockListCategories.mockResolvedValue([]);
    mockListAuditLogs.mockResolvedValue({ items: [], total: 0, page: 1, limit: 20 });
    mockUpdateReport.mockResolvedValue({ id: 'report-1', status: 'IN_REVIEW', assignedToId: null });
    mockGetReportCase.mockResolvedValue({
      id: 'report-1',
      reporterId: 'user-2',
      reporterDisplayName: 'Tanvir',
      targetType: 'LISTING',
      targetId: 'listing-1',
      targetSummary: 'Power Drill',
      reason: 'INACCURATE_LISTING',
      description: 'The description does not match the item.',
      status: 'OPEN',
      assignedToId: null,
      assigneeDisplayName: null,
      createdAt: '2026-12-13T02:00:00.000Z',
      updatedAt: '2026-12-13T02:00:00.000Z',
      evidence: [
        {
          id: 'attachment-1',
          uploaderDisplayName: 'Tanvir',
          mimeType: 'image/jpeg',
          sizeBytes: 1234,
          createdAt: '2026-12-13T02:30:00.000Z',
          url: '/api/v1/reports/report-1/evidence/attachment-1',
        },
      ],
    });
    mockGetDisputeCase.mockResolvedValue({
      id: 'dispute-1',
      bookingId: 'booking-1',
      listingTitle: 'Power Drill',
      ownerId: 'owner-1',
      ownerDisplayName: 'Ayesha',
      borrowerId: 'borrower-1',
      borrowerDisplayName: 'Nusrat',
      reason: 'Item arrived damaged',
      description: 'A crack on the side.',
      status: 'OPEN',
      resolution: null,
      resolutionNote: null,
      openedByDisplayName: 'Nusrat',
      resolvedByDisplayName: null,
      resolvedAt: null,
      createdAt: '2026-12-13T02:00:00.000Z',
      booking: {
        id: 'booking-1',
        status: 'DISPUTED',
        startAt: '2026-12-14T00:00:00.000Z',
        endAt: '2026-12-16T00:00:00.000Z',
        createdAt: '2026-12-13T01:00:00.000Z',
      },
      timeline: [
        {
          id: 'event-1',
          eventType: 'REQUESTED',
          fromStatus: null,
          toStatus: 'PENDING',
          note: null,
          actorDisplayName: 'Nusrat',
          createdAt: '2026-12-13T01:00:00.000Z',
        },
        {
          id: 'event-2',
          eventType: 'DISPUTED',
          fromStatus: 'ACTIVE',
          toStatus: 'DISPUTED',
          note: 'Item arrived damaged',
          actorDisplayName: 'Nusrat',
          createdAt: '2026-12-13T02:00:00.000Z',
        },
      ],
      evidence: [
        {
          id: 'attachment-2',
          uploaderDisplayName: 'Nusrat',
          mimeType: 'image/jpeg',
          sizeBytes: 2345,
          createdAt: '2026-12-13T02:10:00.000Z',
          url: '/api/v1/admin/bookings/booking-1/evidence/attachment-2',
        },
      ],
    });
    mockResolveDispute.mockResolvedValue({
      id: 'dispute-1',
      status: 'RESOLVED',
      resolution: 'NO_VIOLATION',
    });
    mockModerateReview.mockResolvedValue({ id: 'review-1', status: 'APPROVED' });
  });

  it('shows live dashboard numbers, not hardcoded ones', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('Dashboard')).toBeTruthy());
    expect(screen.getByText('Open reports')).toBeTruthy();
    expect(screen.getByText('2')).toBeTruthy();
    expect(screen.getByText('Open disputes')).toBeTruthy();
    // '1' appears twice as a standalone number: open disputes
    // and pending reviews. (Moderators/admins share one line:
    // "1 moderators · 1 admins".)
    expect(screen.getAllByText('1')).toHaveLength(2);
    expect(screen.getByText('Pending reviews')).toBeTruthy();
    expect(screen.getByText(/INACCURATE_LISTING/)).toBeTruthy();
    // Platform health: rates as percentages, null as honest
    // "No data yet", never a fabricated zero.
    expect(screen.getByText('Platform health')).toBeTruthy();
    expect(screen.getByText('75%')).toBeTruthy();
    expect(screen.getByText('5.5 h')).toBeTruthy();
    expect(screen.getAllByText('No data yet')).toHaveLength(2);
  });

  it('updates a report status with the chosen value', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('Reports')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Reports' }));
    await waitFor(() =>
      expect(screen.getByText('The description does not match the item.')).toBeTruthy(),
    );
    fireEvent.change(screen.getByLabelText('Status for report report-1'), {
      target: { value: 'IN_REVIEW' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Update' }));
    await waitFor(() =>
      expect(mockUpdateReport).toHaveBeenCalledWith('report-1', { status: 'IN_REVIEW' }),
    );
  });

  it('resolves a dispute with the chosen resolution, booking outcome and note', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('Disputes')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Disputes' }));
    await waitFor(() => expect(screen.getByText('Power Drill')).toBeTruthy());
    fireEvent.change(screen.getByLabelText('Resolution for dispute dispute-1'), {
      target: { value: 'NO_VIOLATION' },
    });
    // NO_VIOLATION needs an explicit booking outcome
    // (correction A3): the outcome select is enabled only
    // for it, and the resolution alone never restores the
    // booking.
    fireEvent.change(screen.getByLabelText('Booking outcome for dispute dispute-1'), {
      target: { value: 'COMPLETED' },
    });
    fireEvent.change(screen.getByLabelText('Resolution note for dispute dispute-1'), {
      target: { value: 'The crack was pre-existing wear.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Resolve' }));
    await waitFor(() =>
      expect(mockResolveDispute).toHaveBeenCalledWith(
        'dispute-1',
        'NO_VIOLATION',
        'The crack was pre-existing wear.',
        'COMPLETED',
      ),
    );
  });

  it('does not resolve a NO_VIOLATION dispute without a booking outcome', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('Disputes')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Disputes' }));
    await waitFor(() => expect(screen.getByText('Power Drill')).toBeTruthy());
    fireEvent.change(screen.getByLabelText('Resolution for dispute dispute-1'), {
      target: { value: 'NO_VIOLATION' },
    });
    fireEvent.change(screen.getByLabelText('Resolution note for dispute dispute-1'), {
      target: { value: 'The crack was pre-existing wear.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Resolve' }));
    expect(mockResolveDispute).not.toHaveBeenCalled();
  });

  it('opens a report case with its target summary and evidence', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('Reports')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Reports' }));
    await waitFor(() =>
      expect(screen.getByText('The description does not match the item.')).toBeTruthy(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'View case' }));
    await waitFor(() => expect(mockGetReportCase).toHaveBeenCalledWith('report-1'));
    await waitFor(() => expect(screen.getByText(/Reported:/)).toBeTruthy());
    expect(screen.getByText(/Power Drill/)).toBeTruthy();
    const link = screen.getByRole('link', { name: 'Evidence photo' });
    expect(link.getAttribute('href')).toContain('/api/v1/reports/report-1/evidence/attachment-1');
    fireEvent.click(screen.getByRole('button', { name: 'Hide case' }));
    expect(screen.queryByText(/Reported:/)).toBeNull();
  });

  it('opens a dispute case with its timeline and booking evidence', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('Disputes')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Disputes' }));
    await waitFor(() => expect(screen.getByText('Power Drill')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'View case' }));
    await waitFor(() => expect(mockGetDisputeCase).toHaveBeenCalledWith('dispute-1'));
    await waitFor(() => expect(screen.getByText('Timeline')).toBeTruthy());
    expect(screen.getByText(/REQUESTED/)).toBeTruthy();
    // DISPUTED appears twice: the booking status line and the
    // timeline event.
    expect(screen.getAllByText(/DISPUTED/)).toHaveLength(2);
    expect(screen.getByText('Booking evidence')).toBeTruthy();
    const link = screen.getByRole('link', { name: 'Evidence photo' });
    expect(link.getAttribute('href')).toContain(
      '/api/v1/admin/bookings/booking-1/evidence/attachment-2',
    );
  });

  it('pages the reports queue so an older record can be reached and acted on', async () => {
    // 25 reports: page 1 holds 20, page 2 the oldest 5.
    const all = Array.from({ length: 25 }, (_, i) =>
      makeReport({
        id: `report-${i + 1}`,
        description: `Report number ${i + 1}.`,
        createdAt: `2026-12-${String(13 - Math.floor(i / 10)).padStart(2, '0')}T02:00:00.000Z`,
      }),
    );
    mockListReports.mockImplementation((params: unknown) => {
      const page = (params as { page?: number }).page ?? 1;
      const items = all.slice((page - 1) * 20, page * 20);
      return Promise.resolve({ items, total: 25, page, limit: 20 });
    });
    renderPage();
    await waitFor(() => expect(screen.getByText('Reports')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Reports' }));
    await waitFor(() => expect(screen.getByText('Report number 1.')).toBeTruthy());
    expect(screen.getByText('Page 1 of 2 · 25 total')).toBeTruthy();
    expect(screen.queryByText('Report number 25.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Next page of reports' }));
    await waitFor(() => expect(mockListReports).toHaveBeenCalledWith({ page: 2 }));
    await waitFor(() => expect(screen.getByText('Report number 25.')).toBeTruthy());
    expect(screen.getByText('Page 2 of 2 · 25 total')).toBeTruthy();
    // The older record can be acted on from page 2: report-25
    // is the fifth row on the page, so its Update button is
    // the fifth one.
    fireEvent.change(screen.getByLabelText('Status for report report-25'), {
      target: { value: 'IN_REVIEW' },
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'Update' })[4]);
    await waitFor(() =>
      expect(mockUpdateReport).toHaveBeenCalledWith('report-25', { status: 'IN_REVIEW' }),
    );
  });

  it('approves a pending review', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('Reviews')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Reviews' }));
    await waitFor(() => expect(screen.getByText('Excellent lender.')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(mockModerateReview).toHaveBeenCalledWith('review-1', 'APPROVED'));
  });
});
