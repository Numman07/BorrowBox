import { useState } from 'react';
import type { FormEvent } from 'react';
import { ApiError, reviewsApi } from '../lib/api';
import { Alert, Field, SubmitButton, inputClassName } from './ui';

/**
 * Review form for a completed booking (blueprint §5.7).
 * Shown only to a participant of a COMPLETED booking. One
 * review per reviewer per booking: after a successful submit the
 * form is replaced by a confirmation, and a 409 from the API
 * (already reviewed) is shown as a plain message, not an error
 * state the user can retry into.
 */
export default function ReviewForm({ bookingId }: { bookingId: string }): React.ReactElement {
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await reviewsApi.submit(
        bookingId,
        rating,
        comment.trim() === '' ? undefined : comment.trim(),
      );
      setSubmitted(true);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setError('You have already reviewed this booking.');
      } else if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Could not submit your review. Please try again.');
      }
    } finally {
      setBusy(false);
    }
  }

  if (submitted) {
    return (
      <Alert kind="success">
        Thank you — your review was submitted. It will appear on the other person&apos;s profile
        once a moderator approves it.
      </Alert>
    );
  }

  return (
    <form onSubmit={(event) => void onSubmit(event)} className="space-y-4">
      <h2 className="text-lg font-semibold">Leave a review</h2>
      <p className="text-sm text-slate-600">
        How did this borrowing go? Your review is checked by a moderator before it appears.
      </p>
      {error !== null ? <Alert kind="error">{error}</Alert> : null}
      <Field label="Rating">
        <select
          value={rating}
          onChange={(event) => setRating(Number(event.target.value))}
          className={inputClassName}
          aria-label="Rating out of 5"
        >
          {[5, 4, 3, 2, 1].map((value) => (
            <option key={value} value={value}>
              {value} star{value === 1 ? '' : 's'} —{' '}
              {value === 5
                ? 'Excellent'
                : value === 4
                  ? 'Good'
                  : value === 3
                    ? 'Okay'
                    : value === 2
                      ? 'Poor'
                      : 'Very poor'}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Comment (optional)">
        <textarea
          value={comment}
          onChange={(event) => setComment(event.target.value)}
          rows={3}
          maxLength={2000}
          placeholder="What went well, or what could have been better?"
          className={inputClassName}
        />
      </Field>
      <p className="text-xs text-slate-500">{comment.length}/2000 characters</p>
      <SubmitButton busy={busy}>Submit review</SubmitButton>
    </form>
  );
}
