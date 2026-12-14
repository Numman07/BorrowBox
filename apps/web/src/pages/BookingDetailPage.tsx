import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ApiError, bookingsApi, listingImageSrc, type Booking } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Alert, Field, SubmitButton, inputClassName } from '../components/ui';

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

const EVENT_LABELS: Record<string, string> = {
  REQUESTED: 'Requested',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
  READY_FOR_PICKUP: 'Ready for pickup',
  COLLECTED: 'Collected',
  RETURN_REQUESTED: 'Return requested',
  RETURN_CONFIRMED: 'Return confirmed',
  COMPLETED: 'Completed',
  DISPUTED: 'Dispute opened',
  DISPUTE_RESOLVED: 'Dispute resolved',
  EXPIRED: 'Expired',
};

function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));
}

function formatDate(iso: string): string {
  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(new Date(iso));
}

/** Booking detail (blueprint §5.4, §14): participants, dates,
 * event timeline and the actions the current user may take in
 * this state. Actions the user cannot take are never shown. */
export default function BookingDetailPage(): React.ReactElement {
  const { id } = useParams();
  const { user } = useAuth();
  const [booking, setBooking] = useState<Booking | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'not-found' | 'error'>('loading');
  const [reason, setReason] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load(): Promise<void> {
      setStatus('loading');
      try {
        const found = await bookingsApi.get(id ?? '');
        if (cancelled) return;
        setBooking(found);
        setStatus('ready');
      } catch (err: unknown) {
        if (cancelled) return;
        setStatus(err instanceof ApiError && err.status === 404 ? 'not-found' : 'error');
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [id]);

  async function runAction(action: 'approve' | 'reject' | 'cancel'): Promise<void> {
    if (booking === null) return;
    setActionError(null);
    setBusyAction(action);
    try {
      const trimmed = reason.trim();
      const updated =
        action === 'approve'
          ? await bookingsApi.approve(booking.id)
          : action === 'reject'
            ? await bookingsApi.reject(booking.id, trimmed === '' ? undefined : trimmed)
            : await bookingsApi.cancel(booking.id, trimmed === '' ? undefined : trimmed);
      setBooking(updated);
      setReason('');
    } catch (err: unknown) {
      setActionError(
        err instanceof ApiError ? err.message : 'That did not work. Please try again.',
      );
    } finally {
      setBusyAction(null);
    }
  }

  function onActionSubmit(event: FormEvent, action: 'reject' | 'cancel'): void {
    event.preventDefault();
    void runAction(action);
  }

  if (status === 'loading') {
    return (
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <p className="text-sm text-slate-600">Loading booking…</p>
      </div>
    );
  }

  if (status === 'not-found' || booking === null) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <h1 className="text-2xl font-bold">Booking not found</h1>
        <p className="mt-2 text-sm text-slate-600">
          It may have been removed, or it is not one of your bookings.
        </p>
        <Link
          to="/bookings"
          className="mt-4 inline-block font-medium text-cyan-700 hover:underline"
        >
          My bookings
        </Link>
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <Alert kind="error">Could not load this booking. Please try again.</Alert>
      </div>
    );
  }

  const isOwner = user !== null && user.id === booking.owner.id;
  const isBorrower = user !== null && user.id === booking.borrower.id;
  const canApprove = isOwner && booking.status === 'PENDING';
  const canReject = isOwner && booking.status === 'PENDING';
  const canCancel =
    (isBorrower && booking.status === 'PENDING') ||
    ((isOwner || isBorrower) && booking.status === 'APPROVED');
  const mainImage = booking.listing.images[0];

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <Link to="/bookings" className="text-sm font-medium text-cyan-700 hover:underline">
        ← My bookings
      </Link>
      <div className="mt-4 grid gap-8 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h1 className="text-2xl font-bold">
                <Link
                  to={`/listings/${booking.listing.slug}`}
                  className="text-cyan-700 hover:underline"
                >
                  {booking.listing.title}
                </Link>
              </h1>
              <span className="rounded-full bg-slate-200 px-3 py-1 text-sm font-medium text-slate-700">
                {STATUS_LABELS[booking.status] ?? booking.status}
              </span>
            </div>
            {mainImage ? (
              <img
                src={listingImageSrc(mainImage.url)}
                alt={mainImage.altText ?? booking.listing.title}
                className="mt-4 aspect-[4/3] w-full rounded-xl border border-slate-200 object-cover"
              />
            ) : null}
            <dl className="mt-4 space-y-2 text-sm">
              <div className="flex gap-2">
                <dt className="font-medium text-slate-700">Dates</dt>
                <dd>
                  {formatDate(booking.startAt)} – {formatDate(booking.endAt)}
                </dd>
              </div>
              <div className="flex gap-2">
                <dt className="font-medium text-slate-700">Owner</dt>
                <dd>
                  <Link
                    to={`/users/${booking.owner.id}`}
                    className="font-medium text-cyan-700 hover:underline"
                  >
                    {booking.owner.displayName}
                  </Link>
                  {booking.owner.approximateArea !== null
                    ? ` · ${booking.owner.approximateArea}`
                    : ''}
                </dd>
              </div>
              <div className="flex gap-2">
                <dt className="font-medium text-slate-700">Borrower</dt>
                <dd>
                  <Link
                    to={`/users/${booking.borrower.id}`}
                    className="font-medium text-cyan-700 hover:underline"
                  >
                    {booking.borrower.displayName}
                  </Link>
                  {booking.borrower.approximateArea !== null
                    ? ` · ${booking.borrower.approximateArea}`
                    : ''}
                </dd>
              </div>
              {booking.requestMessage !== null ? (
                <div className="flex gap-2">
                  <dt className="font-medium text-slate-700">Request message</dt>
                  <dd>{booking.requestMessage}</dd>
                </div>
              ) : null}
              {booking.approvedAt !== null ? (
                <div className="flex gap-2">
                  <dt className="font-medium text-slate-700">Approved</dt>
                  <dd>{formatDateTime(booking.approvedAt)}</dd>
                </div>
              ) : null}
              {booking.cancelledAt !== null ? (
                <div className="flex gap-2">
                  <dt className="font-medium text-slate-700">Cancelled</dt>
                  <dd>{formatDateTime(booking.cancelledAt)}</dd>
                </div>
              ) : null}
            </dl>
          </div>

          <div className="mt-6 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-semibold">Timeline</h2>
            <ol className="mt-3 space-y-3">
              {(booking.events ?? []).map((event) => (
                <li key={event.id} className="border-l-2 border-cyan-700 pl-3 text-sm">
                  <p className="font-medium">
                    {EVENT_LABELS[event.eventType] ?? event.eventType}
                    {event.actor !== null ? ` · ${event.actor.displayName}` : ' · BorrowBox'}
                  </p>
                  <p className="text-slate-600">{formatDateTime(event.createdAt)}</p>
                  {event.note !== null ? <p className="mt-1 text-slate-700">{event.note}</p> : null}
                </li>
              ))}
            </ol>
          </div>
        </div>

        <aside className="space-y-4">
          {canApprove || canReject || canCancel ? (
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-base font-semibold">Actions</h2>
              {actionError !== null ? (
                <div className="mt-3">
                  <Alert kind="error">{actionError}</Alert>
                </div>
              ) : null}
              {canApprove ? (
                <div className="mt-4">
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void runAction('approve')}
                    className="w-full rounded-lg bg-cyan-700 px-4 py-2 text-sm font-semibold text-white hover:bg-cyan-600 disabled:bg-slate-300"
                  >
                    {busyAction === 'approve' ? 'Approving…' : 'Approve request'}
                  </button>
                </div>
              ) : null}
              {canReject ? (
                <form
                  onSubmit={(event) => onActionSubmit(event, 'reject')}
                  className="mt-4 space-y-3"
                >
                  <Field label="Reason for rejecting (optional)">
                    <input
                      type="text"
                      value={reason}
                      onChange={(event) => setReason(event.target.value)}
                      maxLength={1000}
                      placeholder="Let the borrower know why."
                      className={inputClassName}
                    />
                  </Field>
                  <SubmitButton busy={busyAction === 'reject'}>Reject request</SubmitButton>
                </form>
              ) : null}
              {canCancel ? (
                <form
                  onSubmit={(event) => onActionSubmit(event, 'cancel')}
                  className="mt-4 space-y-3"
                >
                  <Field label="Reason for cancelling (optional)">
                    <input
                      type="text"
                      value={reason}
                      onChange={(event) => setReason(event.target.value)}
                      maxLength={1000}
                      placeholder="Optional note for the other person."
                      className={inputClassName}
                    />
                  </Field>
                  <SubmitButton busy={busyAction === 'cancel'}>Cancel booking</SubmitButton>
                </form>
              ) : null}
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-base font-semibold">Actions</h2>
              <p className="mt-2 text-sm text-slate-600">
                {booking.status === 'PENDING'
                  ? 'Waiting for the owner to approve or reject this request.'
                  : `This booking is ${STATUS_LABELS[booking.status]?.toLowerCase() ?? booking.status.toLowerCase()}. No actions are available right now.`}
              </p>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
