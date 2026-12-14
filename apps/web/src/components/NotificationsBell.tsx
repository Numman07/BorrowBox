import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { notificationsApi } from '../lib/api';
import { useAuth } from '../lib/auth';

/**
 * Notification bell in the header (blueprint §5.6, §15).
 *
 * Polls the unread count every 30 seconds while the user is
 * logged in and the tab is visible. A failed poll keeps the
 * last count — the bell must never break the header. The badge
 * is a link to /notifications, where marking read is an explicit
 * action (opening that page never marks anything read).
 */
export default function NotificationsBell(): React.ReactElement | null {
  const { user } = useAuth();
  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    if (user === null) return undefined;
    let cancelled = false;
    async function refresh(): Promise<void> {
      if (document.hidden) return;
      try {
        const page = await notificationsApi.list({ unreadOnly: true, limit: 1 });
        if (!cancelled) setUnreadCount(page.unreadCount);
      } catch {
        // Keep the last count; the bell is advisory.
      }
    }
    void refresh();
    const timer = setInterval(() => void refresh(), 30_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [user]);

  if (user === null) return null;
  return (
    <Link
      to="/notifications"
      className="relative rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
      aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
    >
      Notifications
      {unreadCount > 0 ? (
        <span
          className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-cyan-700 px-1 text-xs font-bold text-white"
          aria-hidden="true"
        >
          {unreadCount > 9 ? '9+' : unreadCount}
        </span>
      ) : null}
    </Link>
  );
}
