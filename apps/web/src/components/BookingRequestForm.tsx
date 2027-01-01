import { useState } from 'react';
import type { FormEvent } from 'react';
import { ApiError, bookingsApi, type Booking } from '../lib/api';
import { Alert, Field, SubmitButton, inputClassName } from './ui';
import { showToast } from '../lib/toast';

/** Booking request form (blueprint §5.4): start/end dates, pickup
 * rule acceptance and an optional message. Dates are sent as
 * noon UTC so a date picked in any timezone stays that date. */
export default function BookingRequestForm({
  listingId,
  rules,
  feePerDay = null,
  feeCurrency = 'BDT',
  onRequested,
}: {
  listingId: string;
  rules: string | null;
  /** Fee charged for each day, as a decimal string; null = free. */
  feePerDay?: string | null;
  feeCurrency?: string | null;
  onRequested: (booking: Booking) => void;
}): React.ReactElement {
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [message, setMessage] = useState('');
  const [acceptedRules, setAcceptedRules] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    const errors: Record<string, string> = {};
    if (startDate === '') errors['startAt'] = 'Choose a start date.';
    if (endDate === '') errors['endAt'] = 'Choose an end date.';
    if (startDate !== '' && endDate !== '' && endDate <= startDate) {
      errors['endAt'] = 'End must be after the start.';
    }
    if (startDate !== '') {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      if (new Date(`${startDate}T00:00:00`) < today) {
        errors['startAt'] = 'The booking must start in the future.';
      }
    }
    if (!acceptedRules) {
      errors['acceptPickupRules'] = 'You must accept the pickup rules to request this item.';
    }
    setFieldErrors(errors);
    setFormError(null);
    if (Object.keys(errors).length > 0) return;
    setSubmitting(true);
    try {
      const booking = await bookingsApi.request(listingId, {
        startAt: new Date(`${startDate}T12:00:00Z`).toISOString(),
        endAt: new Date(`${endDate}T12:00:00Z`).toISOString(),
        acceptPickupRules: true,
        ...(message.trim() === '' ? {} : { requestMessage: message.trim() }),
      });
      showToast('Booking request sent. The owner will review it.');
      onRequested(booking);
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        const next: Record<string, string> = {};
        for (const detail of err.details) next[detail.field] = detail.message;
        setFieldErrors(next);
        setFormError(err.message);
      } else {
        setFormError('Could not send the request. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  const days =
    startDate !== '' && endDate !== '' && endDate > startDate
      ? Math.max(
          1,
          Math.round(
            (new Date(`${endDate}T12:00:00Z`).getTime() -
              new Date(`${startDate}T12:00:00Z`).getTime()) /
              (24 * 60 * 60 * 1000),
          ),
        )
      : null;
  const feeNumber = feePerDay !== null ? Number(feePerDay) : null;
  const currency = feeCurrency ?? 'BDT';

  return (
    <form onSubmit={(event) => void onSubmit(event)} className="mt-4 space-y-4" noValidate>
      <p className="text-sm text-slate-600">
        Pick the days you need it. The owner replies to your request — nothing is charged now.
      </p>
      <Field label="Start date" error={fieldErrors['startAt']}>
        <input
          type="date"
          value={startDate}
          onChange={(event) => {
            const start = event.target.value;
            setStartDate(start);
            // Default to a one-day borrow so the end date is
            // already sensible; the user can still change it.
            if (start !== '' && (endDate === '' || endDate <= start)) {
              const next = new Date(`${start}T12:00:00Z`);
              next.setUTCDate(next.getUTCDate() + 1);
              setEndDate(next.toISOString().slice(0, 10));
            }
          }}
          min={new Date().toISOString().slice(0, 10)}
          className={inputClassName}
        />
      </Field>
      <Field label="End date" error={fieldErrors['endAt']}>
        <input
          type="date"
          value={endDate}
          onChange={(event) => setEndDate(event.target.value)}
          min={startDate === '' ? new Date().toISOString().slice(0, 10) : startDate}
          className={inputClassName}
        />
      </Field>
      {feeNumber !== null && !Number.isNaN(feeNumber) ? (
        <p className="rounded-lg bg-cyan-50 px-3 py-2 text-sm font-medium text-cyan-900">
          {days !== null
            ? `${days} ${days === 1 ? 'day' : 'days'} × ${feePerDay} ${currency} = ${days * feeNumber} ${currency} total fee (pay the owner directly; BorrowBox does not take payment)`
            : `Fee: ${feePerDay} ${currency} per day. Pick your dates to see the total.`}
        </p>
      ) : (
        <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-800">
          Free to borrow
        </p>
      )}
      <Field label="Message to the owner (optional)" error={fieldErrors['requestMessage']}>
        <textarea
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          maxLength={1000}
          rows={3}
          placeholder="Say hello and explain what you need it for."
          className={inputClassName}
        />
      </Field>
      <div>
        <label className="flex items-start gap-2 text-sm text-slate-700">
          <input
            type="checkbox"
            checked={acceptedRules}
            onChange={(event) => setAcceptedRules(event.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 accent-cyan-700"
          />
          <span>
            I accept the pickup rules for this item.
            {rules !== null ? ` ${rules}` : ''}
          </span>
        </label>
        {fieldErrors['acceptPickupRules'] ? (
          <p className="mt-1 text-sm text-red-600" role="alert">
            {fieldErrors['acceptPickupRules']}
          </p>
        ) : null}
      </div>
      {formError !== null ? <Alert kind="error">{formError}</Alert> : null}
      <SubmitButton busy={submitting}>Send booking request</SubmitButton>
    </form>
  );
}
