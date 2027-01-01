import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ApiError, bookingsApi, listingImageSrc, type Booking } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatDate, formatDateTime } from '../lib/format';
import { Alert, Field, Skeleton, SubmitButton, inputClassName } from '../components/ui';
import ReviewForm from '../components/ReviewForm';
import ReportForm from '../components/ReportForm';
import SafeImage from '../components/SafeImage';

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

/** Booking detail (blueprint §5.4, §14): participants, dates,
 * event timeline and the actions the current user may take in
 * this state. Actions the user cannot take are never shown. */
export default function BookingDetailPage(): React.ReactElement {
  const { id } = useParams();
  const { user } = useAuth();
  const [booking, setBooking] = useState<Booking | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'not-found' | 'error'>('loading');
  const [renderedAt] = useState(() => Date.now());
  const [reason, setReason] = useState('');
  const [conditionNotes, setConditionNotes] = useState('');
  const [note, setNote] = useState('');
  const [disputeReason, setDisputeReason] = useState('');
  const [disputeDescription, setDisputeDescription] = useState('');
  const [showDisputeForm, setShowDisputeForm] = useState(false);
  const [evidenceFile, setEvidenceFile] = useState<File | null>(null);
  const [evidenceError, setEvidenceError] = useState<string | null>(null);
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

  async function runAction(
    action:
      | 'approve'
      | 'reject'
      | 'cancel'
      | 'ready-for-pickup'
      | 'confirm-pickup'
      | 'request-return'
      | 'confirm-return',
  ): Promise<void> {
    if (booking === null) return;
    setActionError(null);
    setBusyAction(action);
    try {
      const trimmedReason = reason.trim();
      const trimmedNotes = conditionNotes.trim();
      const trimmedNote = note.trim();
      const updated =
        action === 'approve'
          ? await bookingsApi.approve(booking.id, booking.version)
          : action === 'reject'
            ? await bookingsApi.reject(
                booking.id,
                booking.version,
                trimmedReason === '' ? undefined : trimmedReason,
              )
            : action === 'cancel'
              ? await bookingsApi.cancel(
                  booking.id,
                  booking.version,
                  trimmedReason === '' ? undefined : trimmedReason,
                )
              : action === 'ready-for-pickup'
                ? await bookingsApi.readyForPickup(
                    booking.id,
                    trimmedNotes === '' ? undefined : trimmedNotes,
                  )
                : action === 'confirm-pickup'
                  ? await bookingsApi.confirmPickup(
                      booking.id,
                      trimmedNote === '' ? undefined : trimmedNote,
                    )
                  : action === 'request-return'
                    ? await bookingsApi.requestReturn(
                        booking.id,
                        trimmedNotes === '' ? undefined : trimmedNotes,
                      )
                    : await bookingsApi.confirmReturn(
                        booking.id,
                        trimmedNote === '' ? undefined : trimmedNote,
                      );
      setBooking(updated);
      setReason('');
      setConditionNotes('');
      setNote('');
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

  function onHandoverSubmit(
    event: FormEvent,
    action: 'ready-for-pickup' | 'confirm-pickup' | 'request-return' | 'confirm-return',
  ): void {
    event.preventDefault();
    void runAction(action);
  }

  async function onDisputeSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (booking === null) return;
    setActionError(null);
    setBusyAction('dispute');
    try {
      const updated = await bookingsApi.openDispute(
        booking.id,
        disputeReason.trim(),
        disputeDescription.trim() === '' ? undefined : disputeDescription.trim(),
      );
      setBooking(updated);
      setDisputeReason('');
      setDisputeDescription('');
      setShowDisputeForm(false);
    } catch (err: unknown) {
      setActionError(
        err instanceof ApiError ? err.message : 'That did not work. Please try again.',
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function onEvidenceSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (booking === null || evidenceFile === null) return;
    setEvidenceError(null);
    setBusyAction('evidence');
    try {
      const added = await bookingsApi.uploadEvidence(booking.id, evidenceFile);
      setBooking({
        ...booking,
        evidence: [...(booking.evidence ?? []), added],
      });
      setEvidenceFile(null);
    } catch (err: unknown) {
      setEvidenceError(
        err instanceof ApiError ? err.message : 'That did not work. Please try again.',
      );
    } finally {
      setBusyAction(null);
    }
  }

  if (status === 'loading') {
    return (
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6" aria-live="polite">
        <Skeleton className="h-8 w-2/3" />
        <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_360px]">
          <div className="space-y-4">
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-40 w-full" />
            <Skeleton className="h-32 w-full" />
          </div>
          <Skeleton className="h-40 w-full" />
        </div>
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
  const isParticipant = isOwner || isBorrower;
  const canApprove = isOwner && booking.status === 'PENDING';
  const canReject = isOwner && booking.status === 'PENDING';
  const canCancel =
    (isBorrower && booking.status === 'PENDING') ||
    ((isOwner || isBorrower) &&
      (booking.status === 'APPROVED' || booking.status === 'READY_FOR_PICKUP'));
  const canReady = isOwner && booking.status === 'APPROVED';
  const canConfirmPickup = isBorrower && booking.status === 'READY_FOR_PICKUP';
  const canRequestReturn = isBorrower && booking.status === 'ACTIVE';
  const canConfirmReturn = isOwner && booking.status === 'RETURN_REQUESTED';
  // Completed bookings stay disputable for exactly 7 days after
  // the original return (blueprint §4.3); the API enforces the
  // same window from the earliest of returnedAt/completedAt, so
  // a staff resolution can never restart it.
  const disputeWindowStart = [booking.returnedAt, booking.completedAt]
    .filter((value): value is string => value !== null)
    .map((value) => new Date(value).getTime())
    .reduce<number | null>(
      (earliest, time) => (earliest === null ? time : Math.min(earliest, time)),
      null,
    );
  const canDispute =
    isParticipant &&
    (['APPROVED', 'READY_FOR_PICKUP', 'ACTIVE', 'RETURN_REQUESTED'].includes(booking.status) ||
      (booking.status === 'COMPLETED' &&
        disputeWindowStart !== null &&
        renderedAt - disputeWindowStart <= 7 * 24 * 60 * 60 * 1000));
  const canUploadEvidence =
    isParticipant &&
    ['APPROVED', 'READY_FOR_PICKUP', 'ACTIVE', 'RETURN_REQUESTED', 'DISPUTED'].includes(
      booking.status,
    );
  const hasActions =
    canApprove ||
    canReject ||
    canCancel ||
    canReady ||
    canConfirmPickup ||
    canRequestReturn ||
    canConfirmReturn ||
    canDispute;
  const mainImage = booking.listing.images[0];

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <Link to="/bookings" className="text-sm font-medium text-cyan-700 hover:underline">
        ← My bookings
      </Link>{' '}
      ·{' '}
      <Link
        to={`/bookings/${booking.id}/messages`}
        className="text-sm font-medium text-cyan-700 hover:underline"
      >
        Messages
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
              <SafeImage
                src={listingImageSrc(mainImage.url)}
                fallbackLabel={booking.listing.title}
                alt={mainImage.altText ?? booking.listing.title}
                className="mt-4 aspect-[4/3] w-full rounded-xl border border-slate-200 object-cover"
              />
            ) : null}
            <dl className="mt-4 space-y-2 text-sm">
              <div className="flex gap-2">
                <dt className="font-medium text-slate-700">Dates</dt>
                <dd>
                  {formatDate(booking.startAt, user?.profile?.timezone)} –{' '}
                  {formatDate(booking.endAt, user?.profile?.timezone)}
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
              {booking.agreement ? (
                <>
                  <div className="flex gap-2">
                    <dt className="font-medium text-slate-700">Agreed pickup area</dt>
                    <dd>{booking.agreement.pickupArea}</dd>
                  </div>
                  <div className="flex gap-2">
                    <dt className="font-medium text-slate-700">Agreed terms</dt>
                    <dd>
                      {booking.agreement.lendingMode === 'FREE'
                        ? 'Free'
                        : `${booking.agreement.optionalFee ?? '0'} ${booking.agreement.feeCurrency} per day`}
                      {booking.agreement.depositAmount !== null
                        ? ` · deposit ${booking.agreement.depositAmount} ${booking.agreement.feeCurrency} (informational)`
                        : ''}
                    </dd>
                  </div>
                  {booking.agreement.rules !== null ? (
                    <div className="flex gap-2">
                      <dt className="font-medium text-slate-700">Agreed rules</dt>
                      <dd className="whitespace-pre-wrap">{booking.agreement.rules}</dd>
                    </div>
                  ) : null}
                </>
              ) : null}
              {booking.requestMessage !== null ? (
                <div className="flex gap-2">
                  <dt className="font-medium text-slate-700">Request message</dt>
                  <dd>{booking.requestMessage}</dd>
                </div>
              ) : null}
              {booking.approvedAt !== null ? (
                <div className="flex gap-2">
                  <dt className="font-medium text-slate-700">Approved</dt>
                  <dd>{formatDateTime(booking.approvedAt, user?.profile?.timezone)}</dd>
                </div>
              ) : null}
              {booking.cancelledAt !== null ? (
                <div className="flex gap-2">
                  <dt className="font-medium text-slate-700">Cancelled</dt>
                  <dd>{formatDateTime(booking.cancelledAt, user?.profile?.timezone)}</dd>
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
                  <p className="text-slate-600">
                    {formatDateTime(event.createdAt, user?.profile?.timezone)}
                  </p>
                  {event.note !== null ? <p className="mt-1 text-slate-700">{event.note}</p> : null}
                </li>
              ))}
            </ol>
          </div>

          {booking.handover !== null && booking.handover !== undefined ? (
            <div className="mt-6 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-base font-semibold">Handover checklist</h2>
              <dl className="mt-3 space-y-2 text-sm">
                {booking.listing.includedAccessories !== null ? (
                  <div className="flex gap-2">
                    <dt className="font-medium text-slate-700">Included accessories</dt>
                    <dd>{booking.listing.includedAccessories}</dd>
                  </div>
                ) : null}
                <div className="flex gap-2">
                  <dt className="font-medium text-slate-700">Owner ready</dt>
                  <dd>
                    {booking.handover.ownerConfirmedAt !== null
                      ? formatDateTime(booking.handover.ownerConfirmedAt, user?.profile?.timezone)
                      : 'Not yet'}
                  </dd>
                </div>
                <div className="flex gap-2">
                  <dt className="font-medium text-slate-700">Borrower collected</dt>
                  <dd>
                    {booking.handover.borrowerConfirmedAt !== null
                      ? formatDateTime(
                          booking.handover.borrowerConfirmedAt,
                          user?.profile?.timezone,
                        )
                      : 'Not yet'}
                  </dd>
                </div>
                {booking.handover.conditionNotes !== null ? (
                  <div className="flex gap-2">
                    <dt className="font-medium text-slate-700">Condition notes</dt>
                    <dd>{booking.handover.conditionNotes}</dd>
                  </div>
                ) : null}
              </dl>
            </div>
          ) : null}

          {booking.returnRecord !== null && booking.returnRecord !== undefined ? (
            <div className="mt-6 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-base font-semibold">Return</h2>
              <dl className="mt-3 space-y-2 text-sm">
                <div className="flex gap-2">
                  <dt className="font-medium text-slate-700">Return requested</dt>
                  <dd>
                    {booking.returnRecord.borrowerRequestedAt !== null
                      ? formatDateTime(
                          booking.returnRecord.borrowerRequestedAt,
                          user?.profile?.timezone,
                        )
                      : 'Not yet'}
                  </dd>
                </div>
                <div className="flex gap-2">
                  <dt className="font-medium text-slate-700">Return confirmed</dt>
                  <dd>
                    {booking.returnRecord.ownerConfirmedAt !== null
                      ? formatDateTime(
                          booking.returnRecord.ownerConfirmedAt,
                          user?.profile?.timezone,
                        )
                      : 'Not yet'}
                  </dd>
                </div>
                {booking.returnRecord.conditionNotes !== null ? (
                  <div className="flex gap-2">
                    <dt className="font-medium text-slate-700">Condition notes</dt>
                    <dd>{booking.returnRecord.conditionNotes}</dd>
                  </div>
                ) : null}
              </dl>
            </div>
          ) : null}

          {(booking.disputes ?? []).length > 0 ? (
            <div className="mt-6 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-base font-semibold">Disputes</h2>
              <ul className="mt-3 space-y-3">
                {(booking.disputes ?? []).map((dispute) => (
                  <li key={dispute.id} className="border-l-2 border-amber-600 pl-3 text-sm">
                    <p className="font-medium">
                      {dispute.reason} · {dispute.status === 'OPEN' ? 'Open' : dispute.status}
                    </p>
                    <p className="text-slate-600">
                      Opened by {dispute.openedBy.displayName} ·{' '}
                      {formatDateTime(dispute.createdAt, user?.profile?.timezone)}
                    </p>
                    {dispute.description !== null ? (
                      <p className="mt-1 text-slate-700">{dispute.description}</p>
                    ) : null}
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-sm text-slate-600">
                A disputed booking stays blocked until a moderator resolves it.
              </p>
            </div>
          ) : null}

          {isParticipant ? (
            <div className="mt-6 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-base font-semibold">Evidence photos</h2>
              {(booking.evidence ?? []).length === 0 ? (
                <p className="mt-2 text-sm text-slate-600">
                  No evidence photos yet. Photos are private — only you and the other participant
                  can see them.
                </p>
              ) : (
                <ul className="mt-3 space-y-2">
                  {(booking.evidence ?? []).map((item) => (
                    <li key={item.id} className="text-sm">
                      <a
                        href={listingImageSrc(item.url)}
                        target="_blank"
                        rel="noreferrer"
                        className="font-medium text-cyan-700 hover:underline"
                      >
                        Evidence photo
                      </a>{' '}
                      <span className="text-slate-600">
                        · {Math.round(item.sizeBytes / 1024)} KB ·{' '}
                        {formatDateTime(item.createdAt, user?.profile?.timezone)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {canUploadEvidence ? (
                <form onSubmit={(event) => void onEvidenceSubmit(event)} className="mt-4 space-y-3">
                  <Field label="Add an evidence photo (JPEG, PNG or WebP, up to 5 MB)">
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={(event) => setEvidenceFile(event.target.files?.[0] ?? null)}
                      className={inputClassName}
                    />
                  </Field>
                  {evidenceError !== null ? <Alert kind="error">{evidenceError}</Alert> : null}
                  <SubmitButton busy={busyAction === 'evidence'} disabled={evidenceFile === null}>
                    Upload evidence
                  </SubmitButton>
                </form>
              ) : null}
            </div>
          ) : null}
        </div>

        <aside className="space-y-4">
          {hasActions ? (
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
                    className="w-full rounded-lg bg-cyan-700 px-4 py-2 text-sm font-semibold text-white hover:bg-cyan-800 disabled:bg-slate-300"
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
              {canReady ? (
                <form
                  onSubmit={(event) => onHandoverSubmit(event, 'ready-for-pickup')}
                  className="mt-4 space-y-3"
                >
                  <Field label="Condition notes (optional)">
                    <input
                      type="text"
                      value={conditionNotes}
                      onChange={(event) => setConditionNotes(event.target.value)}
                      maxLength={1000}
                      placeholder="Condition of the item at handover."
                      className={inputClassName}
                    />
                  </Field>
                  <SubmitButton busy={busyAction === 'ready-for-pickup'}>
                    Mark ready for pickup
                  </SubmitButton>
                </form>
              ) : null}
              {canConfirmPickup ? (
                <form
                  onSubmit={(event) => onHandoverSubmit(event, 'confirm-pickup')}
                  className="mt-4 space-y-3"
                >
                  <Field label="Note (optional)">
                    <input
                      type="text"
                      value={note}
                      onChange={(event) => setNote(event.target.value)}
                      maxLength={1000}
                      placeholder="Anything to note about the pickup."
                      className={inputClassName}
                    />
                  </Field>
                  <SubmitButton busy={busyAction === 'confirm-pickup'}>Confirm pickup</SubmitButton>
                </form>
              ) : null}
              {canRequestReturn ? (
                <form
                  onSubmit={(event) => onHandoverSubmit(event, 'request-return')}
                  className="mt-4 space-y-3"
                >
                  <Field label="Condition notes (optional)">
                    <input
                      type="text"
                      value={conditionNotes}
                      onChange={(event) => setConditionNotes(event.target.value)}
                      maxLength={1000}
                      placeholder="Condition of the item on return."
                      className={inputClassName}
                    />
                  </Field>
                  <SubmitButton busy={busyAction === 'request-return'}>Request return</SubmitButton>
                </form>
              ) : null}
              {canConfirmReturn ? (
                <form
                  onSubmit={(event) => onHandoverSubmit(event, 'confirm-return')}
                  className="mt-4 space-y-3"
                >
                  <Field label="Note (optional)">
                    <input
                      type="text"
                      value={note}
                      onChange={(event) => setNote(event.target.value)}
                      maxLength={1000}
                      placeholder="Anything to note about the return."
                      className={inputClassName}
                    />
                  </Field>
                  <SubmitButton busy={busyAction === 'confirm-return'}>Confirm return</SubmitButton>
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
              {canDispute ? (
                <div className="mt-4">
                  {showDisputeForm ? (
                    <form onSubmit={(event) => void onDisputeSubmit(event)} className="space-y-3">
                      <Field label="Reason for the dispute (required)">
                        <input
                          type="text"
                          value={disputeReason}
                          onChange={(event) => setDisputeReason(event.target.value)}
                          maxLength={500}
                          placeholder="What went wrong?"
                          className={inputClassName}
                        />
                      </Field>
                      <Field label="Details (optional)">
                        <textarea
                          value={disputeDescription}
                          onChange={(event) => setDisputeDescription(event.target.value)}
                          maxLength={2000}
                          rows={3}
                          placeholder="Describe what happened."
                          className={inputClassName}
                        />
                      </Field>
                      <SubmitButton busy={busyAction === 'dispute'}>Open dispute</SubmitButton>
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => setShowDisputeForm(false)}
                        className="w-full rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:bg-slate-100"
                      >
                        Cancel
                      </button>
                    </form>
                  ) : (
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => setShowDisputeForm(true)}
                      className="w-full rounded-lg border border-amber-600 px-4 py-2 text-sm font-semibold text-amber-700 hover:bg-amber-50 disabled:bg-slate-100"
                    >
                      Open a dispute
                    </button>
                  )}
                </div>
              ) : null}
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-base font-semibold">Actions</h2>
              <p className="mt-2 text-sm text-slate-600">
                {booking.status === 'PENDING'
                  ? 'Waiting for the owner to approve or reject this request.'
                  : booking.status === 'DISPUTED'
                    ? 'This booking is disputed. It stays blocked until a moderator resolves it.'
                    : `This booking is ${STATUS_LABELS[booking.status]?.toLowerCase() ?? booking.status.toLowerCase()}. No actions are available right now.`}
              </p>
            </div>
          )}
        </aside>
      </div>
      {isParticipant && booking.status === 'COMPLETED' ? (
        <div className="mt-8 max-w-2xl rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <ReviewForm bookingId={booking.id} />
        </div>
      ) : null}
      {isParticipant ? (
        <div className="mt-8 max-w-2xl rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-semibold">Something wrong with this booking?</h2>
          <p className="mt-1 text-sm text-slate-600">
            If the other person broke the rules or the item was unsafe, report the booking. A
            moderator reviews every report.
          </p>
          <div className="mt-3">
            <ReportForm targetType="BOOKING" targetId={booking.id} targetLabel="booking" />
          </div>
        </div>
      ) : null}
    </div>
  );
}
