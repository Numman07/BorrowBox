import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { API_BASE_URL, ApiError, adminApi } from '../lib/api';
import type {
  AdminAuditLog,
  AdminCategory,
  AdminDashboard,
  AdminDispute,
  AdminDisputeCase,
  AdminListing,
  AdminReport,
  AdminReportCase,
  AdminReview,
  AdminUser,
} from '../lib/api';
import { useAuth } from '../lib/auth';
import { Alert, Field, Skeleton, SubmitButton, inputClassName } from '../components/ui';
import {
  AdminDeletionSection,
  AdminSettingsSection,
  AdminSupportSection,
} from '../components/AdminExtras';
import AdminIdentitySection from '../components/AdminIdentity';

type Section =
  | 'dashboard'
  | 'reports'
  | 'disputes'
  | 'users'
  | 'listings'
  | 'reviews'
  | 'categories'
  | 'audit'
  | 'settings'
  | 'support'
  | 'deletion'
  | 'identity';

const SECTION_LABELS: { id: Section; label: string; adminOnly: boolean }[] = [
  { id: 'dashboard', label: 'Dashboard', adminOnly: false },
  { id: 'reports', label: 'Reports', adminOnly: false },
  { id: 'disputes', label: 'Disputes', adminOnly: false },
  { id: 'users', label: 'Users', adminOnly: false },
  { id: 'listings', label: 'Listings', adminOnly: false },
  { id: 'reviews', label: 'Reviews', adminOnly: false },
  { id: 'categories', label: 'Categories', adminOnly: true },
  { id: 'audit', label: 'Audit log', adminOnly: true },
  { id: 'settings', label: 'Settings', adminOnly: true },
  { id: 'support', label: 'Support', adminOnly: false },
  { id: 'deletion', label: 'Deletion requests', adminOnly: true },
  { id: 'identity', label: 'ID verifications', adminOnly: true },
];

const PAGE_LIMIT = 20;

/**
 * Previous/Next pager for a staff queue (correction B). The
 * queues used to load only the first page and discard the
 * totals, so an older record could never be reached or acted
 * on. The buttons are real buttons, keyboard-reachable, with
 * the page and total announced. The pager sits above the
 * queue (follow-up F3): below a full page of rows it was
 * 80+ Tab stops away at phone width.
 */
function Pager({
  label,
  page,
  total,
  onPage,
}: {
  label: string;
  page: number;
  total: number;
  onPage: (page: number) => void;
}): React.ReactElement {
  const pages = Math.max(1, Math.ceil(total / PAGE_LIMIT));
  return (
    <div className="mt-4 flex flex-wrap items-center gap-3 text-sm">
      <button
        type="button"
        disabled={page <= 1}
        onClick={() => onPage(page - 1)}
        aria-label={`Previous page of ${label}`}
        className="rounded-lg border border-slate-300 px-3 py-2 font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
      >
        Previous
      </button>
      <span role="status">
        Page {page} of {pages} · {total} total
      </span>
      <button
        type="button"
        disabled={page >= pages}
        onClick={() => onPage(page + 1)}
        aria-label={`Next page of ${label}`}
        className="rounded-lg border border-slate-300 px-3 py-2 font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
      >
        Next
      </button>
    </div>
  );
}

function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));
}

function SectionCard({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
      <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
        <span aria-hidden="true" className="h-5 w-1 rounded-full bg-cyan-700" />
        {title}
      </h2>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function ActionForm({
  label,
  placeholder,
  onSubmit,
}: {
  label: string;
  placeholder: string;
  onSubmit: (reason: string) => Promise<void>;
}): React.ReactElement {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSubmit(reason.trim());
      setDone(true);
      setReason('');
    } catch (err) {
      if (err instanceof ApiError) setError(err.message);
      else setError('Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return <p className="text-sm text-emerald-700">Done.</p>;
  }
  return (
    <form onSubmit={(event) => void submit(event)} className="mt-2 flex flex-col gap-2 sm:flex-row">
      <input
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        placeholder={placeholder}
        aria-label={label}
        className={inputClassName}
      />
      <button
        type="submit"
        disabled={busy || reason.trim() === ''}
        className="shrink-0 rounded-lg bg-cyan-700 px-4 py-2 text-sm font-semibold text-white hover:bg-cyan-800 focus:outline-2 focus:outline-offset-2 focus:outline-cyan-700 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {label}
      </button>
      {error !== null ? <Alert kind="error">{error}</Alert> : null}
    </form>
  );
}

/** Change a user's role (admin only). The API refuses changing
 * your own role or another admin's, and records the change in
 * the audit log. */
function RoleForm({
  currentRole,
  onSubmit,
}: {
  currentRole: string;
  onSubmit: (role: string, reason: string) => Promise<void>;
}): React.ReactElement {
  const [role, setRole] = useState(currentRole);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSubmit(role, reason.trim());
      setDone(true);
      setReason('');
    } catch (err) {
      if (err instanceof ApiError) setError(err.message);
      else setError('Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return <p className="text-sm text-emerald-700">Done.</p>;
  }
  return (
    <form onSubmit={(event) => void submit(event)} className="mt-2 flex flex-col gap-2 sm:flex-row">
      <select
        value={role}
        onChange={(event) => setRole(event.target.value)}
        aria-label="New role"
        className={inputClassName}
      >
        {['USER', 'MODERATOR', 'ADMIN'].map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
      <input
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        placeholder="Reason for the role change"
        aria-label="Reason for the role change"
        className={inputClassName}
      />
      <button
        type="submit"
        disabled={busy || reason.trim() === ''}
        className="shrink-0 rounded-lg bg-cyan-700 px-4 py-2 text-sm font-semibold text-white hover:bg-cyan-800 focus:outline-2 focus:outline-offset-2 focus:outline-cyan-700 disabled:cursor-not-allowed disabled:opacity-60"
      >
        Change role
      </button>
      {error !== null ? <Alert kind="error">{error}</Alert> : null}
    </form>
  );
}

/** Rename a category (admin only). The slug never changes. */
function RenameCategoryForm({
  categoryId,
  currentName,
  onRenamed,
}: {
  categoryId: string;
  currentName: string;
  onRenamed: () => void;
}): React.ReactElement {
  const [name, setName] = useState(currentName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (name.trim() === '' || name.trim() === currentName) return;
    setBusy(true);
    setError(null);
    try {
      await adminApi.updateCategory(categoryId, name.trim());
      onRenamed();
    } catch (err) {
      if (err instanceof ApiError) setError(err.message);
      else setError('Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="flex flex-wrap items-center gap-2">
      <input
        value={name}
        onChange={(event) => setName(event.target.value)}
        aria-label={`Rename ${currentName}`}
        className="w-40 rounded-lg border border-slate-300 px-2 py-1 text-sm shadow-sm focus:border-cyan-700 focus:outline-2 focus:outline-cyan-700"
      />
      <button
        type="submit"
        disabled={busy || name.trim() === '' || name.trim() === currentName}
        className="rounded-lg border border-slate-300 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 focus:outline-2 focus:outline-offset-1 focus:outline-cyan-700 disabled:cursor-not-allowed disabled:opacity-50"
      >
        Rename
      </button>
      {error !== null ? <Alert kind="error">{error}</Alert> : null}
    </form>
  );
}

/**
 * Admin and moderation (blueprint §5.8, §11.5).
 *
 * Staff only: moderators see the dashboard, reports, disputes,
 * listings and reviews queues; admins additionally see users,
 * categories and the audit log. Non-staff users are redirected
 * to the home page by the guard below (the API enforces the
 * same split with 403s).
 */
export default function AdminPage(): React.ReactElement {
  const { user } = useAuth();
  const [section, setSection] = useState<Section>('dashboard');
  const [dashboard, setDashboard] = useState<AdminDashboard | null>(null);
  const [reports, setReports] = useState<AdminReport[]>([]);
  const [disputes, setDisputes] = useState<AdminDispute[]>([]);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [listings, setListings] = useState<AdminListing[]>([]);
  const [reviews, setReviews] = useState<AdminReview[]>([]);
  const [categories, setCategories] = useState<AdminCategory[]>([]);
  const [auditLogs, setAuditLogs] = useState<AdminAuditLog[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error' | 'forbidden'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [reportStatus, setReportStatus] = useState<Record<string, string>>({});
  const [reportNote, setReportNote] = useState<Record<string, string>>({});
  const [disputeResolution, setDisputeResolution] = useState<Record<string, string>>({});
  const [disputeOutcome, setDisputeOutcome] = useState<Record<string, 'COMPLETED' | 'CANCELLED'>>(
    {},
  );
  const [disputeNote, setDisputeNote] = useState<Record<string, string>>({});
  const [newCategoryName, setNewCategoryName] = useState('');
  const [newCategorySlug, setNewCategorySlug] = useState('');
  const [categoryError, setCategoryError] = useState<string | null>(null);
  const [categoryBusy, setCategoryBusy] = useState(false);
  const [auditAction, setAuditAction] = useState('');
  const [auditTargetType, setAuditTargetType] = useState('');
  const [auditFilter, setAuditFilter] = useState<{ action?: string; targetType?: string }>({});
  // Per-queue pagination (correction B): each queue keeps its
  // own page and total, so older records stay reachable.
  const [reportPage, setReportPage] = useState(1);
  const [reportTotal, setReportTotal] = useState(0);
  const [disputePage, setDisputePage] = useState(1);
  const [disputeTotal, setDisputeTotal] = useState(0);
  const [reviewPage, setReviewPage] = useState(1);
  const [reviewTotal, setReviewTotal] = useState(0);
  const [userPage, setUserPage] = useState(1);
  const [userTotal, setUserTotal] = useState(0);
  const [listingPage, setListingPage] = useState(1);
  const [listingTotal, setListingTotal] = useState(0);
  const [auditPage, setAuditPage] = useState(1);
  const [auditTotal, setAuditTotal] = useState(0);
  // Staff case views (correction B): one open case at a time
  // per queue, loaded on demand.
  const [reportCase, setReportCase] = useState<{
    id: string;
    data: AdminReportCase | null;
    error: string | null;
  } | null>(null);
  const [disputeCase, setDisputeCase] = useState<{
    id: string;
    data: AdminDisputeCase | null;
    error: string | null;
  } | null>(null);

  const isStaff = user !== null && (user.role === 'MODERATOR' || user.role === 'ADMIN');
  const isAdmin = user !== null && user.role === 'ADMIN';

  // Bumping this re-runs the load effect after a mutation, the
  // way the other pages reload after an action. The loader lives
  // inside the effect (the codebase pattern): calling an external
  // setState function from an effect trips the lint rule against
  // synchronous setState in effects.
  const [refreshKey, setRefreshKey] = useState(0);
  const refresh = (): void => {
    setRefreshKey((key) => key + 1);
  };

  useEffect(() => {
    if (!isStaff) return;
    let cancelled = false;
    async function load(): Promise<void> {
      setStatus('loading');
      setError(null);
      try {
        const [dash, reportList, disputeList, reviewList] = await Promise.all([
          adminApi.dashboard(),
          adminApi.listReports({ page: reportPage }),
          adminApi.listDisputes({ page: disputePage }),
          adminApi.listPendingReviews({ page: reviewPage }),
        ]);
        if (cancelled) return;
        setDashboard(dash);
        setReports(reportList.items);
        setReportTotal(reportList.total);
        setDisputes(disputeList.items);
        setDisputeTotal(disputeList.total);
        setReviews(reviewList.items);
        setReviewTotal(reviewList.total);
        // Listings and users are staff-wide (moderators
        // moderate listings and restrict ordinary accounts);
        // categories and the audit log stay admin-only.
        const [listingList, userList] = await Promise.all([
          adminApi.listListings({ page: listingPage }),
          adminApi.listUsers({ page: userPage }),
        ]);
        if (cancelled) return;
        setListings(listingList.items);
        setListingTotal(listingList.total);
        setUsers(userList.items);
        setUserTotal(userList.total);
        if (isAdmin) {
          const [categoryList, auditList] = await Promise.all([
            adminApi.listCategories(),
            adminApi.listAuditLogs({ ...auditFilter, page: auditPage }),
          ]);
          if (cancelled) return;
          setCategories(categoryList);
          setAuditLogs(auditList.items);
          setAuditTotal(auditList.total);
        }
        setStatus('ready');
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 403) setStatus('forbidden');
        else {
          setStatus('error');
          setError(err instanceof ApiError ? err.message : 'Could not load the admin area.');
        }
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [
    isStaff,
    isAdmin,
    refreshKey,
    auditFilter,
    reportPage,
    disputePage,
    reviewPage,
    userPage,
    listingPage,
    auditPage,
  ]);

  if (!isStaff) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h1 className="text-xl font-bold">Admin area</h1>
          <p className="mt-2 text-sm text-slate-600">
            This area is for moderators and admins. If you are staff, please log in with your staff
            account.
          </p>
        </div>
      </div>
    );
  }

  async function updateReportStatus(report: AdminReport): Promise<void> {
    const statusValue = reportStatus[report.id];
    const note = reportNote[report.id];
    if (statusValue === undefined) return;
    await adminApi.updateReport(report.id, {
      status: statusValue,
      ...(note !== undefined && note.trim() !== '' ? { note: note.trim() } : {}),
    });
    refresh();
  }

  /**
   * Staff case views (correction B). The case loads on demand
   * and the access is audited server-side; closing the case
   * hides it without another request.
   */
  async function viewReportCase(report: AdminReport): Promise<void> {
    if (reportCase?.id === report.id) {
      setReportCase(null);
      return;
    }
    setReportCase({ id: report.id, data: null, error: null });
    try {
      const data = await adminApi.getReportCase(report.id);
      setReportCase({ id: report.id, data, error: null });
    } catch (err) {
      setReportCase({
        id: report.id,
        data: null,
        error: err instanceof ApiError ? err.message : 'Could not load the case.',
      });
    }
  }

  async function viewDisputeCase(dispute: AdminDispute): Promise<void> {
    if (disputeCase?.id === dispute.id) {
      setDisputeCase(null);
      return;
    }
    setDisputeCase({ id: dispute.id, data: null, error: null });
    try {
      const data = await adminApi.getDisputeCase(dispute.id);
      setDisputeCase({ id: dispute.id, data, error: null });
    } catch (err) {
      setDisputeCase({
        id: dispute.id,
        data: null,
        error: err instanceof ApiError ? err.message : 'Could not load the case.',
      });
    }
  }

  /**
   * The booking outcome a resolution implies (correction A3).
   * RESOLVED_* completes the booking, ACCOUNT_ACTION and
   * UNRESOLVED cancel it; NO_VIOLATION requires an explicit
   * choice because the finding alone cannot decide it.
   */
  function impliedOutcome(resolution: string | undefined): 'COMPLETED' | 'CANCELLED' | null {
    if (resolution === 'RESOLVED_RETURNED' || resolution === 'RESOLVED_COMPENSATION_OFF_PLATFORM')
      return 'COMPLETED';
    if (resolution === 'ACCOUNT_ACTION' || resolution === 'UNRESOLVED') return 'CANCELLED';
    return null;
  }

  async function resolveDispute(dispute: AdminDispute): Promise<void> {
    const resolution = disputeResolution[dispute.id];
    const note = disputeNote[dispute.id];
    const outcome = impliedOutcome(resolution) ?? disputeOutcome[dispute.id];
    if (
      resolution === undefined ||
      outcome === undefined ||
      note === undefined ||
      note.trim() === ''
    )
      return;
    await adminApi.resolveDispute(dispute.id, resolution, note.trim(), outcome);
    refresh();
  }

  async function createCategory(event: FormEvent): Promise<void> {
    event.preventDefault();
    setCategoryBusy(true);
    setCategoryError(null);
    try {
      await adminApi.createCategory(newCategoryName.trim(), newCategorySlug.trim());
      setNewCategoryName('');
      setNewCategorySlug('');
      refresh();
    } catch (err) {
      if (err instanceof ApiError) setCategoryError(err.message);
      else setCategoryError('Could not create the category.');
    } finally {
      setCategoryBusy(false);
    }
  }

  const visibleSections = SECTION_LABELS.filter((entry) => !entry.adminOnly || isAdmin);

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <div>
        <h1 className="text-2xl font-bold">Admin</h1>
        <p className="mt-1 text-sm text-slate-600">
          {isAdmin ? 'Admin' : 'Moderator'} tools: reports, disputes, reviews and platform data.
        </p>
      </div>
      <nav
        aria-label="Admin sections"
        className="mt-5 flex flex-wrap gap-2 rounded-xl border border-slate-200 bg-white p-2 shadow-sm"
      >
        {visibleSections.map((entry) => (
          <button
            key={entry.id}
            type="button"
            onClick={() => setSection(entry.id)}
            aria-pressed={section === entry.id}
            className={`rounded-full px-4 py-2 text-sm font-semibold transition-colors ${
              section === entry.id
                ? 'bg-cyan-700 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            {entry.label}
          </button>
        ))}
      </nav>

      <div className="mt-6 space-y-6">
        {status === 'loading' ? (
          <div className="space-y-3" aria-live="polite">
            <Skeleton className="h-8 w-48" />
            <Skeleton className="h-40 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : status === 'error' ? (
          <div className="space-y-3">
            <Alert kind="error">{error ?? 'Could not load the admin area.'}</Alert>
            <button
              type="button"
              onClick={refresh}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
            >
              Try again
            </button>
          </div>
        ) : status === 'forbidden' ? (
          <Alert kind="error">You do not have access to this area.</Alert>
        ) : section === 'dashboard' && dashboard !== null ? (
          <SectionCard title="Dashboard">
            <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3 sm:gap-4">
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Users
                </dt>
                <dd className="mt-1 text-2xl font-extrabold text-slate-900">
                  {dashboard.users.total}
                </dd>
                <dd className="text-slate-600">
                  {dashboard.users.moderators} moderators · {dashboard.users.admins} admins
                </dd>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Listings
                </dt>
                <dd className="mt-1 text-2xl font-extrabold text-slate-900">
                  {dashboard.listings.total}
                </dd>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Bookings
                </dt>
                <dd className="mt-1 text-2xl font-extrabold text-slate-900">
                  {dashboard.bookings.total}
                </dd>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Open reports
                </dt>
                <dd className="mt-1 text-2xl font-extrabold text-slate-900">
                  {dashboard.reports.open}
                </dd>
                <dd className="text-slate-600">{dashboard.reports.total} total</dd>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Open disputes
                </dt>
                <dd className="mt-1 text-2xl font-extrabold text-slate-900">
                  {dashboard.disputes.open}
                </dd>
                <dd className="text-slate-600">{dashboard.disputes.total} total</dd>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Pending reviews
                </dt>
                <dd className="mt-1 text-2xl font-extrabold text-slate-900">
                  {dashboard.reviews.pending}
                </dd>
                <dd className="text-slate-600">{dashboard.reviews.total} total</dd>
              </div>
            </dl>
            <h3 className="mt-8 text-base font-bold text-slate-900">Platform health</h3>
            <dl className="mt-2 grid grid-cols-2 gap-4 text-sm sm:grid-cols-3">
              {(
                [
                  ['Listing conversion', dashboard.analytics.listingConversion, 'rate'],
                  ['Activation rate', dashboard.analytics.activationRate ?? null, 'rate'],
                  ['Request conversion', dashboard.analytics.requestConversionRate ?? null, 'rate'],
                  ['Approval rate', dashboard.analytics.approvalRate, 'rate'],
                  ['Completion rate', dashboard.analytics.completionRate, 'rate'],
                  ['Cancellation rate', dashboard.analytics.cancellationRate, 'rate'],
                  ['Dispute rate', dashboard.analytics.disputeRate, 'rate'],
                  ['Repeat usage', dashboard.analytics.repeatUsageRate, 'rate'],
                  [
                    'Median first response',
                    dashboard.analytics.medianTimeToFirstResponseHours,
                    'hours',
                  ],
                  [
                    'Median safety response',
                    dashboard.analytics.medianSafetyResponseHours,
                    'hours',
                  ],
                ] as [string, number | null, 'rate' | 'hours'][]
              ).map(([label, value, kind]) => (
                <div key={label} className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    {label}
                  </dt>
                  <dd className="mt-1 text-2xl font-extrabold text-slate-900">
                    {value === null
                      ? 'No data yet'
                      : kind === 'rate'
                        ? `${Math.round(value * 100)}%`
                        : `${value} h`}
                  </dd>
                </div>
              ))}
            </dl>
            <h3 className="mt-8 text-base font-bold text-slate-900">Recent reports</h3>
            {dashboard.recentReports.length === 0 ? (
              <p className="mt-2 text-sm text-slate-600">No reports yet.</p>
            ) : (
              <ul className="mt-2 space-y-2 text-sm">
                {dashboard.recentReports.map((report) => (
                  <li key={report.id}>
                    {report.reason} · {report.targetType} · {report.status} ·{' '}
                    {formatDateTime(report.createdAt)}
                  </li>
                ))}
              </ul>
            )}
            <h3 className="mt-8 text-base font-bold text-slate-900">Recent disputes</h3>
            {dashboard.recentDisputes.length === 0 ? (
              <p className="mt-2 text-sm text-slate-600">No disputes yet.</p>
            ) : (
              <ul className="mt-2 space-y-2 text-sm">
                {dashboard.recentDisputes.map((dispute) => (
                  <li key={dispute.id}>
                    {dispute.reason} · {dispute.status} · {formatDateTime(dispute.createdAt)}
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
        ) : section === 'reports' ? (
          <SectionCard title="Reports">
            <Pager label="reports" page={reportPage} total={reportTotal} onPage={setReportPage} />
            {reports.length === 0 ? (
              <p className="text-sm text-slate-600">No reports.</p>
            ) : (
              <ul className="space-y-4">
                {reports.map((report) => (
                  <li
                    key={report.id}
                    className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
                  >
                    <p className="text-sm">
                      <span className="font-semibold">{report.reason}</span> · {report.targetType} ·{' '}
                      {report.status} · reported by {report.reporterDisplayName} ·{' '}
                      {formatDateTime(report.createdAt)}
                    </p>
                    <p className="mt-1 text-sm text-slate-700">{report.description}</p>
                    <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                      <select
                        value={reportStatus[report.id] ?? report.status}
                        onChange={(event) =>
                          setReportStatus((prev) => ({ ...prev, [report.id]: event.target.value }))
                        }
                        aria-label={`Status for report ${report.id}`}
                        className={inputClassName}
                      >
                        <option value="OPEN">Open</option>
                        <option value="IN_REVIEW">In review</option>
                        <option value="ACTION_TAKEN">Action taken</option>
                        <option value="DISMISSED">Dismissed</option>
                      </select>
                      <input
                        value={reportNote[report.id] ?? ''}
                        onChange={(event) =>
                          setReportNote((prev) => ({ ...prev, [report.id]: event.target.value }))
                        }
                        placeholder="Note (required when closing)"
                        aria-label={`Note for report ${report.id}`}
                        className={inputClassName}
                      />
                      <button
                        type="button"
                        onClick={() => void updateReportStatus(report)}
                        className="shrink-0 rounded-lg bg-cyan-700 px-4 py-2 text-sm font-semibold text-white hover:bg-cyan-800"
                      >
                        Update
                      </button>
                      <button
                        type="button"
                        onClick={() => void viewReportCase(report)}
                        className="shrink-0 rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
                      >
                        {reportCase?.id === report.id ? 'Hide case' : 'View case'}
                      </button>
                    </div>
                    {reportCase?.id === report.id ? (
                      <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
                        {reportCase.data === null ? (
                          reportCase.error !== null ? (
                            <Alert kind="error">{reportCase.error}</Alert>
                          ) : (
                            <p className="text-slate-600">Loading case…</p>
                          )
                        ) : (
                          <>
                            <p>
                              <span className="font-semibold">Reported:</span>{' '}
                              {reportCase.data.targetSummary ?? reportCase.data.targetId} (
                              {reportCase.data.targetType})
                            </p>
                            <p className="mt-1">
                              <span className="font-semibold">Assigned to:</span>{' '}
                              {reportCase.data.assigneeDisplayName ?? 'Nobody yet'}
                            </p>
                            {reportCase.data.evidence.length === 0 ? (
                              <p className="mt-2 text-slate-600">No evidence photos attached.</p>
                            ) : (
                              <ul className="mt-2 space-y-1">
                                {reportCase.data.evidence.map((item) => (
                                  <li key={item.id}>
                                    <a
                                      href={`${API_BASE_URL}${item.url}`}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="font-medium text-cyan-700 hover:underline"
                                    >
                                      Evidence photo
                                    </a>{' '}
                                    · {item.uploaderDisplayName} · {formatDateTime(item.createdAt)}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </>
                        )}
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
        ) : section === 'disputes' ? (
          <SectionCard title="Disputes">
            <Pager
              label="disputes"
              page={disputePage}
              total={disputeTotal}
              onPage={setDisputePage}
            />
            {disputes.length === 0 ? (
              <p className="text-sm text-slate-600">No disputes.</p>
            ) : (
              <ul className="space-y-4">
                {disputes.map((dispute) => (
                  <li key={dispute.id} className="border-b border-slate-100 pb-4 last:border-b-0">
                    <p className="text-sm">
                      <span className="font-semibold">{dispute.listingTitle}</span> ·{' '}
                      {dispute.reason} · opened by {dispute.openedByDisplayName} · {dispute.status}
                    </p>
                    {dispute.description !== null ? (
                      <p className="mt-1 text-sm text-slate-700">{dispute.description}</p>
                    ) : null}
                    {dispute.status !== 'RESOLVED' ? (
                      <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                        <select
                          value={disputeResolution[dispute.id] ?? ''}
                          onChange={(event) =>
                            setDisputeResolution((prev) => ({
                              ...prev,
                              [dispute.id]: event.target.value,
                            }))
                          }
                          aria-label={`Resolution for dispute ${dispute.id}`}
                          className={inputClassName}
                        >
                          <option value="" disabled>
                            Choose a resolution
                          </option>
                          <option value="RESOLVED_RETURNED">Resolved — item returned</option>
                          <option value="RESOLVED_COMPENSATION_OFF_PLATFORM">
                            Resolved — compensation off-platform
                          </option>
                          <option value="NO_VIOLATION">No violation</option>
                          <option value="ACCOUNT_ACTION">Account action</option>
                          <option value="UNRESOLVED">Unresolved</option>
                        </select>
                        <select
                          value={
                            impliedOutcome(disputeResolution[dispute.id]) ??
                            disputeOutcome[dispute.id] ??
                            ''
                          }
                          disabled={impliedOutcome(disputeResolution[dispute.id]) !== null}
                          onChange={(event) =>
                            setDisputeOutcome((prev) => ({
                              ...prev,
                              [dispute.id]: event.target.value as 'COMPLETED' | 'CANCELLED',
                            }))
                          }
                          aria-label={`Booking outcome for dispute ${dispute.id}`}
                          className={inputClassName}
                        >
                          <option value="" disabled>
                            Choose the booking outcome
                          </option>
                          <option value="COMPLETED">Complete the booking</option>
                          <option value="CANCELLED">Cancel the booking</option>
                        </select>
                        <input
                          value={disputeNote[dispute.id] ?? ''}
                          onChange={(event) =>
                            setDisputeNote((prev) => ({
                              ...prev,
                              [dispute.id]: event.target.value,
                            }))
                          }
                          placeholder="Resolution note (staff only)"
                          aria-label={`Resolution note for dispute ${dispute.id}`}
                          className={inputClassName}
                        />
                        <button
                          type="button"
                          onClick={() => void resolveDispute(dispute)}
                          className="shrink-0 rounded-lg bg-cyan-700 px-4 py-2 text-sm font-semibold text-white hover:bg-cyan-800"
                        >
                          Resolve
                        </button>
                      </div>
                    ) : (
                      <p className="mt-1 text-sm text-slate-600">
                        Resolved: {dispute.resolution} ·{' '}
                        {dispute.resolvedAt !== null ? formatDateTime(dispute.resolvedAt) : ''}
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={() => void viewDisputeCase(dispute)}
                      className="mt-2 shrink-0 rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
                    >
                      {disputeCase?.id === dispute.id ? 'Hide case' : 'View case'}
                    </button>
                    {disputeCase?.id === dispute.id ? (
                      <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
                        {disputeCase.data === null ? (
                          disputeCase.error !== null ? (
                            <Alert kind="error">{disputeCase.error}</Alert>
                          ) : (
                            <p className="text-slate-600">Loading case…</p>
                          )
                        ) : (
                          <>
                            <p>
                              <span className="font-semibold">Booking:</span>{' '}
                              {disputeCase.data.listingTitle} · {disputeCase.data.booking.status} ·{' '}
                              {disputeCase.data.ownerDisplayName} →{' '}
                              {disputeCase.data.borrowerDisplayName}
                            </p>
                            {disputeCase.data.resolutionNote !== null ? (
                              <p className="mt-1">
                                <span className="font-semibold">Staff note:</span>{' '}
                                {disputeCase.data.resolutionNote}
                              </p>
                            ) : null}
                            <h3 className="mt-3 font-semibold">Timeline</h3>
                            <ul className="mt-1 space-y-1">
                              {disputeCase.data.timeline.map((event) => (
                                <li key={event.id}>
                                  {event.eventType}
                                  {event.fromStatus !== null || event.toStatus !== null
                                    ? ` (${event.fromStatus ?? '—'} → ${event.toStatus ?? '—'})`
                                    : ''}
                                  {event.note !== null ? ` — ${event.note}` : ''} ·{' '}
                                  {event.actorDisplayName ?? 'System'} ·{' '}
                                  {formatDateTime(event.createdAt)}
                                </li>
                              ))}
                            </ul>
                            <h3 className="mt-3 font-semibold">Booking evidence</h3>
                            {disputeCase.data.evidence.length === 0 ? (
                              <p className="mt-1 text-slate-600">No evidence photos attached.</p>
                            ) : (
                              <ul className="mt-1 space-y-1">
                                {disputeCase.data.evidence.map((item) => (
                                  <li key={item.id}>
                                    <a
                                      href={`${API_BASE_URL}${item.url}`}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="font-medium text-cyan-700 hover:underline"
                                    >
                                      Evidence photo
                                    </a>{' '}
                                    · {item.uploaderDisplayName} · {formatDateTime(item.createdAt)}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </>
                        )}
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
        ) : section === 'users' && isStaff ? (
          <SectionCard title="Users">
            <Pager label="users" page={userPage} total={userTotal} onPage={setUserPage} />
            {users.length === 0 ? (
              <p className="text-sm text-slate-600">No users.</p>
            ) : (
              <ul className="space-y-4">
                {users.map((listed) => (
                  <li key={listed.id} className="border-b border-slate-100 pb-4 last:border-b-0">
                    <p className="text-sm">
                      <span className="font-semibold">{listed.displayName}</span> · {listed.email} ·{' '}
                      {listed.role} · {listed.status}
                    </p>
                    <div className="mt-2 space-y-2">
                      <ActionForm
                        label="Restore account"
                        placeholder="Reason for restoring to active"
                        onSubmit={async (reason) => {
                          await adminApi.updateUserStatus(listed.id, 'ACTIVE', reason);
                          refresh();
                        }}
                      />
                      <ActionForm
                        label="Limit account"
                        placeholder="Reason for limiting"
                        onSubmit={async (reason) => {
                          await adminApi.updateUserStatus(listed.id, 'LIMITED', reason);
                          refresh();
                        }}
                      />
                      <ActionForm
                        label="Suspend account"
                        placeholder="Reason for suspending"
                        onSubmit={async (reason) => {
                          await adminApi.updateUserStatus(listed.id, 'SUSPENDED', reason);
                          refresh();
                        }}
                      />
                      {isAdmin ? (
                        <RoleForm
                          currentRole={listed.role}
                          onSubmit={async (role, reason) => {
                            await adminApi.updateUserRole(listed.id, role, reason);
                            refresh();
                          }}
                        />
                      ) : null}
                      <ActionForm
                        label="Warn user"
                        placeholder="Warning message"
                        onSubmit={async (reason) => {
                          await adminApi.warnUser(listed.id, reason);
                          refresh();
                        }}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
        ) : section === 'listings' && isStaff ? (
          <SectionCard title="Listings">
            <Pager
              label="listings"
              page={listingPage}
              total={listingTotal}
              onPage={setListingPage}
            />
            {listings.length === 0 ? (
              <p className="text-sm text-slate-600">No listings.</p>
            ) : (
              <ul className="space-y-4">
                {listings.map((listing) => (
                  <li key={listing.id} className="border-b border-slate-100 pb-4 last:border-b-0">
                    <p className="text-sm">
                      <span className="font-semibold">{listing.title}</span> · {listing.status} ·{' '}
                      {listing.categoryName} · by {listing.ownerDisplayName}
                    </p>
                    <div className="mt-2 space-y-2">
                      <ActionForm
                        label="Hide listing"
                        placeholder="Reason for hiding"
                        onSubmit={async (reason) => {
                          await adminApi.moderateListing(listing.id, 'HIDE', reason);
                          refresh();
                        }}
                      />
                      <ActionForm
                        label="Restore listing"
                        placeholder="Reason for restoring"
                        onSubmit={async (reason) => {
                          await adminApi.moderateListing(listing.id, 'RESTORE', reason);
                          refresh();
                        }}
                      />
                      <ActionForm
                        label="Remove listing"
                        placeholder="Reason for removing"
                        onSubmit={async (reason) => {
                          await adminApi.moderateListing(listing.id, 'REMOVE', reason);
                          refresh();
                        }}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
        ) : section === 'reviews' ? (
          <SectionCard title="Reviews awaiting moderation">
            <Pager label="reviews" page={reviewPage} total={reviewTotal} onPage={setReviewPage} />
            {reviews.length === 0 ? (
              <p className="text-sm text-slate-600">No pending reviews.</p>
            ) : (
              <ul className="space-y-4">
                {reviews.map((review) => (
                  <li key={review.id} className="border-b border-slate-100 pb-4 last:border-b-0">
                    <p className="text-sm">
                      <span className="font-semibold">{review.rating} out of 5</span> ·{' '}
                      {review.listingTitle} · {review.reviewerDisplayName} →{' '}
                      {review.revieweeDisplayName} · {formatDateTime(review.createdAt)}
                    </p>
                    {review.comment !== null ? (
                      <p className="mt-1 text-sm text-slate-700">{review.comment}</p>
                    ) : null}
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          void adminApi.moderateReview(review.id, 'APPROVED').then(() => refresh())
                        }
                        className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800"
                      >
                        Approve
                      </button>
                      <ActionForm
                        label="Reject review"
                        placeholder="Reason for rejecting"
                        onSubmit={async (reason) => {
                          await adminApi.moderateReview(review.id, 'REJECTED', reason);
                          refresh();
                        }}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
        ) : section === 'categories' && isAdmin ? (
          <SectionCard title="Categories">
            <form
              onSubmit={(event) => void createCategory(event)}
              className="flex flex-col gap-2 sm:flex-row"
            >
              <Field label="Name">
                <input
                  value={newCategoryName}
                  onChange={(event) => setNewCategoryName(event.target.value)}
                  placeholder="Category name"
                  className={inputClassName}
                />
              </Field>
              <Field label="Slug">
                <input
                  value={newCategorySlug}
                  onChange={(event) => setNewCategorySlug(event.target.value)}
                  placeholder="lowercase-slug"
                  className={inputClassName}
                />
              </Field>
              <div className="flex items-end">
                <SubmitButton busy={categoryBusy}>Create category</SubmitButton>
              </div>
            </form>
            {categoryError !== null ? <Alert kind="error">{categoryError}</Alert> : null}
            <ul className="mt-4 space-y-2 text-sm">
              {categories.map((category) => (
                <li key={category.id} className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{category.name}</span> · {category.slug} ·{' '}
                  {category.listingCount} {category.listingCount === 1 ? 'listing' : 'listings'}
                  <RenameCategoryForm
                    categoryId={category.id}
                    currentName={category.name}
                    onRenamed={refresh}
                  />
                </li>
              ))}
            </ul>
          </SectionCard>
        ) : section === 'audit' && isAdmin ? (
          <SectionCard title="Audit log">
            <Pager
              label="audit entries"
              page={auditPage}
              total={auditTotal}
              onPage={setAuditPage}
            />
            <form
              onSubmit={(event) => {
                event.preventDefault();
                setAuditPage(1);
                setAuditFilter({
                  ...(auditAction === '' ? {} : { action: auditAction }),
                  ...(auditTargetType === '' ? {} : { targetType: auditTargetType }),
                });
              }}
              className="mb-4 flex flex-col gap-2 sm:flex-row"
            >
              <Field label="Action">
                <input
                  value={auditAction}
                  onChange={(event) => setAuditAction(event.target.value)}
                  placeholder="e.g. USER_STATUS"
                  className={inputClassName}
                />
              </Field>
              <Field label="Target type">
                <select
                  value={auditTargetType}
                  onChange={(event) => setAuditTargetType(event.target.value)}
                  className={inputClassName}
                >
                  <option value="">Any type</option>
                  {[
                    'USER',
                    'LISTING',
                    'BOOKING',
                    'MESSAGE',
                    'REVIEW',
                    'REPORT',
                    'DISPUTE',
                    'CATEGORY',
                  ].map((type) => (
                    <option key={type} value={type}>
                      {type}
                    </option>
                  ))}
                </select>
              </Field>
              <div className="flex items-end gap-2">
                <SubmitButton busy={false}>Apply filters</SubmitButton>
                <button
                  type="button"
                  onClick={() => {
                    setAuditAction('');
                    setAuditTargetType('');
                    setAuditPage(1);
                    setAuditFilter({});
                  }}
                  className="rounded-lg border border-slate-300 px-4 py-3 text-sm font-medium text-slate-700 hover:bg-slate-100 focus:outline-2 focus:outline-offset-2 focus:outline-cyan-700"
                >
                  Clear
                </button>
              </div>
            </form>
            {auditLogs.length === 0 ? (
              <p className="text-sm text-slate-600">No audit entries.</p>
            ) : (
              <ul className="space-y-3 text-sm">
                {auditLogs.map((entry) => (
                  <li key={entry.id} className="border-b border-slate-100 pb-3 last:border-b-0">
                    <span className="font-semibold">{entry.action}</span> · {entry.targetType} ·{' '}
                    {entry.actorDisplayName ?? 'System'} · {formatDateTime(entry.createdAt)}
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
        ) : section === 'settings' && isAdmin ? (
          <SectionCard title="Platform settings">
            <AdminSettingsSection />
          </SectionCard>
        ) : section === 'support' ? (
          <SectionCard title="Support tickets">
            <AdminSupportSection />
          </SectionCard>
        ) : section === 'deletion' && isAdmin ? (
          <SectionCard title="Deletion requests">
            <AdminDeletionSection />
          </SectionCard>
        ) : section === 'identity' && isAdmin ? (
          <AdminIdentitySection />
        ) : null}
      </div>
    </div>
  );
}
