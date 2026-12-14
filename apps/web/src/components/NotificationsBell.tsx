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
      className="relative flex items-center rounded-lg px-2 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 sm:px-3"
      aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
    >
      {/* Bell icon on phones (correction D4 follow-up, 13 Dec 2026):
          the full "Notifications" word overflowed the account
          header at 390px and overlapped the logo. The link's
          aria-label keeps the name for screen readers. */}
      <svg
        aria-hidden="true"
        className="h-5 w-5 sm:hidden"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M14.857 17.082a23.848 23.848 0 005.454-1.31A8.967 8.967 0 0118 9.75v-.7V9A6 6 0 006 9v.75a8.967 8.967 0 01-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 01-5.714 0m5.714 0a3 3 0 11-5.714 0"
        />
      </svg>
      <span className="hidden sm:inline">Notifications</span>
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
