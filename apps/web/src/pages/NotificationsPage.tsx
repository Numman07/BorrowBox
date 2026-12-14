import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, notificationsApi, type NotificationItem } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Alert, Skeleton } from '../components/ui';

function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));
}

/** Notifications (blueprint §5.6, §15).
 *
 * Opening this page never marks anything read: marking is an
 * explicit action — one notification, or all of them — by the
 * owner only. Each notification links to its booking; the
 * booking page re-checks that the viewer is a participant, so
 * the deep link is safe. */
export default function NotificationsPage(): React.ReactElement {
  const { user } = useAuth();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (user === null) return undefined;
    let cancelled = false;
    async function load(): Promise<void> {
      setStatus('loading');
      try {
        const res = await notificationsApi.list({ page, limit: 20, unreadOnly });
        if (cancelled) return;
        setItems(res.notifications);
        setUnreadCount(res.unreadCount);
        setTotal(res.total);
        setStatus('ready');
      } catch {
        if (cancelled) return;
        setStatus('error');
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [user, page, unreadOnly]);

  async function onMarkRead(id: string): Promise<void> {
    setError(null);
    try {
      await notificationsApi.markRead(id);
      setItems((prev) =>
        prev.map((n) => (n.id === id ? { ...n, readAt: new Date().toISOString() } : n)),
      );
      setUnreadCount((prev) => Math.max(0, prev - 1));
    } catch (err: unknown) {
      setError(err instanceof ApiError ? err.message : 'Could not mark the notification read.');
    }
  }

  async function onMarkAllRead(): Promise<void> {
    setError(null);
    try {
      await notificationsApi.markAllRead();
      setItems((prev) => prev.map((n) => ({ ...n, readAt: n.readAt ?? new Date().toISOString() })));
      setUnreadCount(0);
    } catch (err: unknown) {
      setError(err instanceof ApiError ? err.message : 'Could not mark the notifications read.');
    }
  }

  if (user === null) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
        <Alert kind="info">
          Please{' '}
          <Link className="font-medium underline" to="/login">
            log in
          </Link>{' '}
          to see your notifications.
        </Alert>
      </div>
    );
  }

  const totalPages = Math.max(1, Math.ceil(total / 20));

  return (
    <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold">Notifications</h1>
        {unreadCount > 0 ? (
          <button
            type="button"
            onClick={() => void onMarkAllRead()}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
          >
            Mark all as read ({unreadCount} unread)
          </button>
        ) : null}
      </div>
      <div className="mt-4 flex gap-2" role="group" aria-label="Filter notifications">
        <button
          type="button"
          onClick={() => {
            setUnreadOnly(false);
            setPage(1);
          }}
          aria-pressed={!unreadOnly}
          className={`rounded-full px-3 py-1 text-sm font-medium ${
            !unreadOnly ? 'bg-cyan-700 text-white' : 'border border-slate-300 text-slate-700'
          }`}
        >
          All
        </button>
        <button
          type="button"
          onClick={() => {
            setUnreadOnly(true);
            setPage(1);
          }}
          aria-pressed={unreadOnly}
          className={`rounded-full px-3 py-1 text-sm font-medium ${
            unreadOnly ? 'bg-cyan-700 text-white' : 'border border-slate-300 text-slate-700'
          }`}
        >
          Unread ({unreadCount})
        </button>
      </div>

      {error !== null ? (
        <div className="mt-4">
          <Alert kind="error">{error}</Alert>
        </div>
      ) : null}

      {status === 'loading' ? (
        <div className="mt-6 space-y-3" aria-live="polite">
          {Array.from({ length: 5 }).map((_, index) => (
            <Skeleton key={index} className="h-16 w-full" />
          ))}
        </div>
      ) : status === 'error' ? (
        <div className="mt-6">
          <Alert kind="error">Notifications could not be loaded. Please try again.</Alert>
        </div>
      ) : items.length === 0 ? (
        <p className="mt-6 rounded-lg border border-slate-200 bg-white p-4 text-slate-600">
          {unreadOnly ? 'No unread notifications.' : 'No notifications yet.'}
        </p>
      ) : (
        <ul className="mt-6 space-y-3">
          {items.map((item) => (
            <li
              key={item.id}
              className={`rounded-lg border p-4 ${
                item.readAt === null ? 'border-cyan-200 bg-cyan-50' : 'border-slate-200 bg-white'
              }`}
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="font-medium">
                    {item.readAt === null ? (
                      <span
                        className="mr-2 inline-block h-2 w-2 rounded-full bg-cyan-700"
                        aria-label="Unread"
                      />
                    ) : null}
                    {item.title}
                  </p>
                  <p className="mt-1 text-sm text-slate-700">{item.body}</p>
                  <p className="mt-1 text-xs text-slate-500">{formatDateTime(item.createdAt)}</p>
                  {item.targetType === 'BOOKING' ? (
                    <p className="mt-2">
                      <Link
                        className="text-sm font-medium text-cyan-700 hover:underline"
                        to={`/bookings/${item.targetId}`}
                      >
                        View booking
                      </Link>
                    </p>
                  ) : item.targetType === 'USER' ? (
                    <p className="mt-2">
                      <Link
                        className="text-sm font-medium text-cyan-700 hover:underline"
                        to={`/users/${item.targetId}`}
                      >
                        View profile
                      </Link>
                    </p>
                  ) : item.targetType === 'REPORT' ? (
                    <p className="mt-2">
                      <Link
                        className="text-sm font-medium text-cyan-700 hover:underline"
                        to="/safety"
                      >
                        Help &amp; safety
                      </Link>
                    </p>
                  ) : null}
                </div>
                {item.readAt === null ? (
                  <button
                    type="button"
                    onClick={() => void onMarkRead(item.id)}
                    className="shrink-0 rounded-lg border border-slate-300 px-3 py-1 text-sm font-medium text-slate-700 hover:bg-slate-100"
                  >
                    Mark as read
                  </button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      {totalPages > 1 ? (
        <div className="mt-6 flex items-center gap-4">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 disabled:opacity-50"
          >
            Previous
          </button>
          <span className="text-sm text-slate-600">
            Page {page} of {totalPages}
          </span>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 disabled:opacity-50"
          >
            Next
          </button>
        </div>
      ) : null}
    </div>
  );
}
