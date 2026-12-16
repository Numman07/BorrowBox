import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { bookingsApi, type Booking } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Alert, Skeleton } from '../components/ui';

interface CalendarBooking extends Booking {
  role: 'borrowed' | 'lent';
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Local calendar day key (yyyy-mm-dd) for a Date. */
function dayKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * Booking calendar (blueprint P1): the member's borrowed and
 * lent bookings on a month grid. A booking occupies every local
 * day from its start day through the day before its end day
 * (half-open interval, matching the booking rules); a same-day
 * booking occupies its start day. Cancelled, rejected and
 * expired bookings are history, not calendar entries, and a
 * post-return dispute (returnedAt set) is a case about a
 * returned item, not calendar occupancy.
 */
export default function CalendarPage(): React.ReactElement {
  const { user } = useAuth();
  const [bookings, setBookings] = useState<CalendarBooking[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [cursor, setCursor] = useState(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });

  useEffect(() => {
    if (user === null) return;
    let cancelled = false;
    async function load(): Promise<void> {
      setStatus('loading');
      try {
        // Date-range retrieval for the visible month with
        // complete pagination (Phase 12): no 50-per-side cutoff.
        const from = new Date(cursor.year, cursor.month, 1).toISOString();
        const to = new Date(cursor.year, cursor.month + 1, 1).toISOString();
        async function loadRole(role: 'borrowed' | 'lent'): Promise<CalendarBooking[]> {
          const items: CalendarBooking[] = [];
          let page = 1;
          for (;;) {
            const result = await bookingsApi.list({ role, limit: 50, page, from, to });
            items.push(...result.items.map((booking) => ({ ...booking, role })));
            if (page >= result.totalPages || result.items.length === 0) break;
            page += 1;
          }
          return items;
        }
        const [borrowed, lent] = await Promise.all([loadRole('borrowed'), loadRole('lent')]);
        if (cancelled) return;
        setBookings([...borrowed, ...lent]);
        setStatus('ready');
      } catch {
        if (!cancelled) setStatus('error');
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [user, cursor]);

  const byDay = useMemo(() => {
    const map = new Map<string, CalendarBooking[]>();
    for (const booking of bookings) {
      if (['CANCELLED', 'REJECTED', 'EXPIRED'].includes(booking.status)) continue;
      if (booking.status === 'DISPUTED' && booking.returnedAt !== null) continue;
      const start = new Date(booking.startAt);
      const end = new Date(booking.endAt);
      const day = new Date(start.getFullYear(), start.getMonth(), start.getDate());
      // Half-open: the end day itself is free again, unless the
      // booking starts and ends on the same local day.
      const last =
        dayKey(start) === dayKey(end)
          ? day
          : new Date(end.getFullYear(), end.getMonth(), end.getDate() - 1);
      while (day <= last) {
        const key = dayKey(day);
        const entries = map.get(key) ?? [];
        entries.push(booking);
        map.set(key, entries);
        day.setDate(day.getDate() + 1);
      }
    }
    return map;
  }, [bookings]);

  if (user === null) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
        <h1 className="text-2xl font-bold">Booking calendar</h1>
        <p className="mt-2 text-sm text-slate-600">
          <Link to="/login" className="font-medium text-cyan-700 hover:underline">
            Log in
          </Link>{' '}
          to see your bookings on a calendar.
        </p>
      </div>
    );
  }

  const firstOfMonth = new Date(cursor.year, cursor.month, 1);
  const daysInMonth = new Date(cursor.year, cursor.month + 1, 0).getDate();
  const leadingBlanks = firstOfMonth.getDay();
  const monthLabel = new Intl.DateTimeFormat(undefined, {
    month: 'long',
    year: 'numeric',
  }).format(firstOfMonth);
  const todayKey = dayKey(new Date());

  function moveMonth(delta: number): void {
    setCursor((current) => {
      const next = new Date(current.year, current.month + delta, 1);
      return { year: next.getFullYear(), month: next.getMonth() };
    });
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Booking calendar</h1>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => moveMonth(-1)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium hover:bg-slate-50"
          >
            Previous month
          </button>
          <span className="min-w-36 text-center font-semibold" aria-live="polite">
            {monthLabel}
          </span>
          <button
            type="button"
            onClick={() => moveMonth(1)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium hover:bg-slate-50"
          >
            Next month
          </button>
        </div>
      </div>
      <p className="mt-2 text-sm text-slate-600">
        <span className="mr-3">
          <span className="mr-1 inline-block h-3 w-3 rounded bg-cyan-600" aria-hidden="true" />
          Borrowed
        </span>
        <span>
          <span className="mr-1 inline-block h-3 w-3 rounded bg-amber-500" aria-hidden="true" />
          Lent
        </span>
      </p>

      {status === 'loading' ? (
        <div className="mt-6" role="status" aria-label="Loading calendar">
          <Skeleton className="h-96 w-full" />
        </div>
      ) : status === 'error' ? (
        <div className="mt-6">
          <Alert kind="error">Could not load your bookings. Please try again later.</Alert>
        </div>
      ) : (
        <div className="mt-6 overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full min-w-[42rem] table-fixed border-collapse text-sm">
            <caption className="sr-only">Bookings in {monthLabel}</caption>
            <thead>
              <tr>
                {WEEKDAYS.map((weekday) => (
                  <th
                    key={weekday}
                    scope="col"
                    className="border-b border-slate-200 px-2 py-2 text-left font-medium text-slate-600"
                  >
                    {weekday}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: Math.ceil((leadingBlanks + daysInMonth) / 7) }, (_, week) => (
                <tr key={week}>
                  {Array.from({ length: 7 }, (_, weekday) => {
                    const dayNumber = week * 7 + weekday - leadingBlanks + 1;
                    if (dayNumber < 1 || dayNumber > daysInMonth) {
                      return (
                        <td
                          key={weekday}
                          className="border-b border-slate-100 px-2 py-2 align-top"
                        />
                      );
                    }
                    const date = new Date(cursor.year, cursor.month, dayNumber);
                    const entries = byDay.get(dayKey(date)) ?? [];
                    const isToday = dayKey(date) === todayKey;
                    return (
                      <td
                        key={weekday}
                        className={`border-b border-slate-100 px-2 py-2 align-top ${
                          isToday ? 'bg-cyan-50' : ''
                        }`}
                      >
                        <span
                          className={`font-medium ${isToday ? 'text-cyan-800' : 'text-slate-700'}`}
                        >
                          {dayNumber}
                          {isToday ? <span className="sr-only"> (today)</span> : null}
                        </span>
                        <ul className="mt-1 space-y-1">
                          {entries.map((booking) => (
                            <li key={`${booking.id}-${booking.role}`}>
                              <Link
                                to={`/bookings/${booking.id}`}
                                className={`block truncate rounded px-1.5 py-0.5 text-xs font-medium text-white hover:underline ${
                                  booking.role === 'borrowed' ? 'bg-cyan-700' : 'bg-amber-600'
                                }`}
                                title={`${booking.listing.title} (${booking.role}, ${booking.status.toLowerCase()})`}
                              >
                                {booking.listing.title}
                              </Link>
                            </li>
                          ))}
                        </ul>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-4 text-sm text-slate-600">
        Showing every borrowed and lent booking that overlaps this month. Cancelled, rejected and
        expired bookings are not shown.
      </p>
    </div>
  );
}
