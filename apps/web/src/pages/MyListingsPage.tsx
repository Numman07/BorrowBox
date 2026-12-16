import { useEffect, useRef, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { ApiError, listingsApi, type Listing } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Alert } from '../components/ui';
import ListingCard from '../components/ListingCard';

const STATUS_OPTIONS = [
  { value: '', label: 'All statuses' },
  { value: 'DRAFT', label: 'Draft' },
  { value: 'PUBLISHED', label: 'Published' },
  { value: 'PAUSED', label: 'Paused' },
  { value: 'ARCHIVED', label: 'Archived' },
  { value: 'UNDER_REVIEW', label: 'Under review' },
] as const;

/** The owner's own listings, with status actions (blueprint §7). */
export default function MyListingsPage(): React.ReactElement {
  const { user, loading } = useAuth();
  const [items, setItems] = useState<Listing[]>([]);
  const [total, setTotal] = useState(0);
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(0);
  const [loadingList, setLoadingList] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  // Phase 9: keyboard focus for the inline delete confirm. When
  // the confirm row appears, focus moves to its confirm button;
  // cancelling returns focus to that row's Delete button. Without
  // this, the clicked button unmounts and focus drops to <body>.
  const confirmButtonRef = useRef<HTMLButtonElement | null>(null);
  const deleteButtonRefs = useRef(new Map<string, HTMLButtonElement | null>());
  const lastConfirmId = useRef<string | null>(null);

  useEffect(() => {
    if (confirmDeleteId !== null) {
      lastConfirmId.current = confirmDeleteId;
      confirmButtonRef.current?.focus();
    } else if (lastConfirmId.current !== null) {
      deleteButtonRefs.current.get(lastConfirmId.current)?.focus();
      lastConfirmId.current = null;
    }
  }, [confirmDeleteId]);

  useEffect(() => {
    if (user === null) return;
    let cancelled = false;
    async function load(): Promise<void> {
      setLoadingList(true);
      setError(null);
      try {
        const res = await listingsApi.getMine({
          status: statusFilter === '' ? undefined : statusFilter,
          page,
        });
        if (cancelled) return;
        setItems(res.items);
        setTotal(res.total);
        setTotalPages(res.totalPages);
        setLoadingList(false);
      } catch (err: unknown) {
        if (cancelled) return;
        setError(err instanceof ApiError ? err.message : 'Could not load your listings.');
        setLoadingList(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [user, statusFilter, page]);

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <p className="text-sm text-slate-600">Loading…</p>
      </div>
    );
  }
  if (user === null) return <Navigate to="/login" replace />;

  async function runAction(
    id: string,
    action: () => Promise<unknown>,
    doneMessage: string,
  ): Promise<void> {
    setBusyId(id);
    setError(null);
    setNotice(null);
    try {
      await action();
      setNotice(doneMessage);
      // Refresh the list so statuses update.
      const res = await listingsApi.getMine({
        status: statusFilter === '' ? undefined : statusFilter,
        page,
      });
      setItems(res.items);
      setTotal(res.total);
      setTotalPages(res.totalPages);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That did not work. Please try again.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">My listings</h1>
          <p className="mt-1 text-sm text-slate-600">
            {total} {total === 1 ? 'listing' : 'listings'} · drafts, published, paused and archived.
          </p>
        </div>
        <Link
          to="/listings/new"
          className="rounded-lg bg-cyan-700 px-4 py-2 text-sm font-semibold text-white hover:bg-cyan-800"
        >
          Create a listing
        </Link>
      </div>

      <div className="mt-6 flex gap-3">
        <label className="text-sm font-medium text-slate-700" htmlFor="my-status-filter">
          Status
        </label>
        <select
          id="my-status-filter"
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm shadow-sm focus:border-cyan-700 focus:outline-2 focus:outline-cyan-700"
          value={statusFilter}
          onChange={(event) => {
            setStatusFilter(event.target.value);
            setPage(1);
          }}
        >
          {STATUS_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>

      {notice !== null ? (
        <div className="mt-4">
          <Alert kind="success">{notice}</Alert>
        </div>
      ) : null}
      {error !== null ? (
        <div className="mt-4">
          <Alert kind="error">{error}</Alert>
        </div>
      ) : null}

      {loadingList ? (
        <p className="mt-6 text-sm text-slate-600">Loading your listings…</p>
      ) : items.length === 0 ? (
        <div className="mt-6 rounded-xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <p className="text-lg font-semibold">You have no listings yet</p>
          <p className="mt-2 text-sm text-slate-600">
            Create your first listing — a tool, a camera, a book — and neighbours can borrow it.
          </p>
          <Link
            to="/listings/new"
            className="mt-4 inline-block rounded-lg bg-cyan-700 px-4 py-2 text-sm font-semibold text-white hover:bg-cyan-800"
          >
            Create a listing
          </Link>
        </div>
      ) : (
        <>
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((item) => (
              <div key={item.id}>
                <ListingCard listing={item} />
                <div className="mt-2 flex flex-wrap gap-2 px-1">
                  <span className="rounded-full bg-slate-100 px-2 py-1 text-xs font-medium text-slate-700">
                    {item.status}
                  </span>
                  {(item.pendingRequestCount ?? 0) > 0 ? (
                    <Link
                      to="/bookings?tab=incoming"
                      className="rounded-full bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-200"
                      aria-label={`${item.pendingRequestCount} incoming request(s) for ${item.title}`}
                    >
                      {item.pendingRequestCount} incoming request
                      {item.pendingRequestCount === 1 ? '' : 's'}
                    </Link>
                  ) : null}
                  <Link
                    to={`/listings/${item.slug}/edit`}
                    className="rounded-lg border border-slate-300 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    Edit
                  </Link>
                  {item.status === 'DRAFT' || item.status === 'PAUSED' ? (
                    <button
                      type="button"
                      disabled={busyId === item.id}
                      onClick={() =>
                        void runAction(
                          item.id,
                          () => listingsApi.publish(item.id),
                          'Listing published.',
                        )
                      }
                      className="rounded-lg border border-slate-300 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                    >
                      Publish
                    </button>
                  ) : null}
                  {item.status === 'PUBLISHED' ? (
                    <button
                      type="button"
                      disabled={busyId === item.id}
                      onClick={() =>
                        void runAction(item.id, () => listingsApi.pause(item.id), 'Listing paused.')
                      }
                      className="rounded-lg border border-slate-300 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                    >
                      Pause
                    </button>
                  ) : null}
                  {item.status !== 'ARCHIVED' ? (
                    <button
                      type="button"
                      disabled={busyId === item.id}
                      onClick={() =>
                        void runAction(
                          item.id,
                          () => listingsApi.archive(item.id),
                          'Listing archived.',
                        )
                      }
                      className="rounded-lg border border-slate-300 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                    >
                      Archive
                    </button>
                  ) : null}
                  {confirmDeleteId === item.id ? (
                    <span role="group" aria-label={`Delete ${item.title}?`} className="flex gap-1">
                      <button
                        type="button"
                        ref={confirmButtonRef}
                        disabled={busyId === item.id}
                        onClick={() => {
                          setConfirmDeleteId(null);
                          void runAction(
                            item.id,
                            () => listingsApi.remove(item.id),
                            'Listing deleted.',
                          );
                        }}
                        className="rounded-lg border border-red-300 px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50 focus:outline-2 focus:outline-offset-1 focus:outline-red-700 disabled:opacity-50"
                      >
                        Confirm delete?
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded-lg border border-slate-300 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 focus:outline-2 focus:outline-offset-1 focus:outline-cyan-700"
                      >
                        Cancel
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      ref={(el) => {
                        deleteButtonRefs.current.set(item.id, el);
                      }}
                      onClick={() => setConfirmDeleteId(item.id)}
                      className="rounded-lg border border-slate-300 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 focus:outline-2 focus:outline-offset-1 focus:outline-cyan-700"
                    >
                      Delete
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
          {totalPages > 1 ? (
            <nav
              className="mt-6 flex items-center justify-center gap-3"
              aria-label="My listing pages"
            >
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Previous
              </button>
              <span className="text-sm text-slate-600">
                Page {page} of {totalPages}
              </span>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage(page + 1)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Next
              </button>
            </nav>
          ) : null}
        </>
      )}
    </div>
  );
}
