import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ApiError, bookingsApi, type Booking } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatDate } from '../lib/format';
import { Alert, Skeleton } from '../components/ui';

const STATUS_LABELS: Record<string, string> = {
  PENDING: 'Pending',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
  READY_FOR_PICKUP: 'Ready for pickup',
  ACTIVE: 'Active',
  RETURN_REQUESTED: 'Return requested',
  COMPLETED: 'Completed',
  DISPUTED: 'Disputed',
  EXPIRED: 'Expired',
};

const STATUS_CLASSES: Record<string, string> = {
  PENDING: 'bg-amber-100 text-amber-800',
  APPROVED: 'bg-emerald-100 text-emerald-800',
  REJECTED: 'bg-slate-200 text-slate-700',
  CANCELLED: 'bg-slate-200 text-slate-700',
  READY_FOR_PICKUP: 'bg-cyan-100 text-cyan-800',
  ACTIVE: 'bg-cyan-100 text-cyan-800',
  RETURN_REQUESTED: 'bg-violet-100 text-violet-800',
  COMPLETED: 'bg-emerald-100 text-emerald-800',
  DISPUTED: 'bg-red-100 text-red-800',
  EXPIRED: 'bg-slate-200 text-slate-700',
};

type Tab = 'borrowed' | 'lent' | 'incoming';

const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'borrowed', label: 'Borrowed' },
  { id: 'lent', label: 'Lent' },
  { id: 'incoming', label: 'Incoming requests' },
];

/** My bookings (blueprint §5.4): borrowed, lent and incoming
 * requests. Incoming requests are lent bookings still PENDING. */
export default function BookingsPage(): React.ReactElement {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState<Tab>(
    searchParams.get('tab') === 'incoming' ? 'incoming' : 'borrowed',
  );
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [total, setTotal] = useState(0);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');

  useEffect(() => {
    if (user === null) return;
    let cancelled = false;
    async function load(): Promise<void> {
      setStatus('loading');
      try {
        const params = tab === 'incoming' ? { role: 'lent', status: 'PENDING' } : { role: tab };
        const res = await bookingsApi.list(params);
        if (cancelled) return;
        setBookings(res.items);
        setTotal(res.total);
        setStatus('ready');
      } catch (err: unknown) {
        if (cancelled) return;
        setStatus(err instanceof ApiError && err.status === 401 ? 'ready' : 'error');
        if (!(err instanceof ApiError && err.status === 401)) setBookings([]);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [user, tab]);

  if (user === null) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <h1 className="text-2xl font-bold">My bookings</h1>
        <p className="mt-2 text-sm text-slate-600">
          <Link to="/login" className="font-medium text-cyan-700 hover:underline">
            Log in
          </Link>{' '}
          to see your bookings.
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <h1 className="text-2xl font-bold">My bookings</h1>
      <div className="mt-4 flex gap-2" role="tablist" aria-label="Bookings">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
            className={`rounded-lg px-4 py-2 text-sm font-medium ${
              tab === item.id
                ? 'bg-cyan-700 text-white'
                : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {status === 'loading' ? (
        <div className="mt-6 space-y-3" aria-live="polite">
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} className="h-16 w-full" />
          ))}
        </div>
      ) : status === 'error' ? (
        <div className="mt-6">
          <Alert kind="error">Could not load your bookings. Please try again.</Alert>
        </div>
      ) : bookings.length === 0 ? (
        <div className="mt-6 rounded-xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <p className="text-lg font-semibold">
            {tab === 'borrowed'
              ? 'You have not requested any items yet.'
              : tab === 'lent'
                ? 'Nobody has booked your items yet.'
                : 'No incoming requests right now.'}
          </p>
          <p className="mt-2 text-sm text-slate-600">
            {tab === 'borrowed'
              ? 'Browse items near you and send your first request.'
              : 'When someone requests one of your items, it will appear here.'}
          </p>
          {tab === 'borrowed' ? (
            <Link
              to="/browse"
              className="mt-4 inline-block rounded-lg bg-cyan-700 px-4 py-2 text-sm font-semibold text-white hover:bg-cyan-800"
            >
              Browse items
            </Link>
          ) : null}
        </div>
      ) : (
        <div className="mt-6 space-y-3">
          <p className="text-sm text-slate-600">
            {total} booking{total === 1 ? '' : 's'}
          </p>
          {bookings.map((booking) => {
            const other = tab === 'borrowed' ? booking.owner : booking.borrower;
            return (
              <Link
                key={booking.id}
                to={`/bookings/${booking.id}`}
                className="block rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-cyan-700"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">{booking.listing.title}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_CLASSES[booking.status] ?? 'bg-slate-200 text-slate-700'}`}
                  >
                    {STATUS_LABELS[booking.status] ?? booking.status}
                  </span>
                </div>
                <p className="mt-1 text-sm text-slate-600">
                  {formatDate(booking.startAt, user?.profile?.timezone)} –{' '}
                  {formatDate(booking.endAt, user?.profile?.timezone)} ·{' '}
                  {tab === 'borrowed' ? 'Owner' : 'Borrower'}: {other.displayName}
                </p>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
