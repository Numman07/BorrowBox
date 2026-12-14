import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, REPORT_REASONS, reportsApi } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Alert, Field, SubmitButton, inputClassName } from './ui';

/**
 * Report a listing, booking, user, message or review
 * (blueprint §5.8, §7.2).
 *
 * Phase 8 built the report API and the admin queue but no
 * user-facing form, so the Help & safety page promised a report
 * route that did not exist. This is that form. It is a
 * disclosure: the form stays hidden behind a "Report" button so
 * the detail page stays clean, and after a successful submit it
 * is replaced by a confirmation (a second report on the same
 * target is refused by the API with 409, and the error is shown
 * inline).
 */
export default function ReportForm({
  targetType,
  targetId,
  targetLabel,
}: {
  targetType: 'USER' | 'LISTING' | 'MESSAGE' | 'BOOKING' | 'REVIEW';
  targetId: string;
  targetLabel: string;
}): React.ReactElement {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<string>(REPORT_REASONS[0].value);
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await reportsApi.create({
        targetType,
        targetId,
        reason,
        description: description.trim(),
      });
      setSubmitted(true);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'Could not submit the report. Please try again.',
      );
    } finally {
      setBusy(false);
    }
  }

  if (user === null) {
    return (
      <p className="text-sm text-slate-600">
        <Link to="/login" className="font-medium text-cyan-700 hover:underline">
          Log in
        </Link>{' '}
        to report this {targetLabel}.
      </p>
    );
  }

  if (submitted) {
    return <Alert kind="success">Report submitted. A moderator will review it.</Alert>;
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 focus:outline-2 focus:outline-offset-2 focus:outline-cyan-700"
      >
        Report this {targetLabel}
      </button>
    );
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-3">
      <Field label="Reason">
        <select
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          className={inputClassName}
        >
          {REPORT_REASONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </Field>
      <Field label="What happened?">
        <textarea
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          maxLength={2000}
          rows={3}
          placeholder="Describe what happened, with enough detail for a moderator to check it."
          className={inputClassName}
        />
      </Field>
      <p className="text-xs text-slate-500">{description.length}/2000 characters</p>
      {error !== null ? <Alert kind="error">{error}</Alert> : null}
      <div className="flex gap-2">
        <SubmitButton busy={busy} disabled={description.trim() === ''}>
          Submit report
        </SubmitButton>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="shrink-0 rounded-lg border border-slate-300 px-4 py-3 text-sm font-medium text-slate-700 hover:bg-slate-100 focus:outline-2 focus:outline-offset-2 focus:outline-cyan-700"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
