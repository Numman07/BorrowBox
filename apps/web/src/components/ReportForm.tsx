import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, REPORT_REASONS, reportsApi } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Alert, Field, SubmitButton, inputClassName } from './ui';

// Same limit as the server (MAX_EVIDENCE_PER_REPORT).
const MAX_EVIDENCE = 8;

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
  const [reportId, setReportId] = useState<string | null>(null);
  // Evidence uploads (correction B): each file tracks its own
  // status, so a failure and its retry never touch the report
  // itself or the files that already uploaded.
  const [evidence, setEvidence] = useState<
    { file: File; status: 'pending' | 'uploading' | 'uploaded' | 'failed'; error: string | null }[]
  >([]);

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const created = await reportsApi.create({
        targetType,
        targetId,
        reason,
        description: description.trim(),
      });
      setReportId(created.id);
      setSubmitted(true);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'Could not submit the report. Please try again.',
      );
    } finally {
      setBusy(false);
    }
  }

  function addEvidence(files: FileList | null): void {
    if (files === null || reportId === null) return;
    const chosen = Array.from(files).slice(0, MAX_EVIDENCE - evidence.length);
    if (chosen.length === 0) return;
    setEvidence((prev) => [
      ...prev,
      ...chosen.map((file) => ({ file, status: 'pending' as const, error: null })),
    ]);
  }

  async function uploadOne(index: number): Promise<void> {
    const entry = evidence[index];
    if (entry === undefined || reportId === null || entry.status === 'uploading') return;
    setEvidence((prev) =>
      prev.map((item, i) => (i === index ? { ...item, status: 'uploading', error: null } : item)),
    );
    try {
      await reportsApi.uploadEvidence(reportId, entry.file);
      setEvidence((prev) =>
        prev.map((item, i) => (i === index ? { ...item, status: 'uploaded', error: null } : item)),
      );
    } catch (err) {
      setEvidence((prev) =>
        prev.map((item, i) =>
          i === index
            ? {
                ...item,
                status: 'failed',
                error: err instanceof ApiError ? err.message : 'Upload failed. Please try again.',
              }
            : item,
        ),
      );
    }
  }

  async function uploadAll(): Promise<void> {
    for (let i = 0; i < evidence.length; i += 1) {
      if (evidence[i]?.status === 'pending' || evidence[i]?.status === 'failed') {
        await uploadOne(i);
      }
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
    const uploaded = evidence.filter((item) => item.status === 'uploaded').length;
    const failed = evidence.filter((item) => item.status === 'failed').length;
    return (
      <div className="space-y-3">
        <Alert kind="success">Report submitted. A moderator will review it.</Alert>
        <Field label={`Add evidence photos (optional, up to ${MAX_EVIDENCE})`}>
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            disabled={evidence.length >= MAX_EVIDENCE}
            onChange={(event) => {
              addEvidence(event.target.files);
              event.target.value = '';
            }}
            aria-label="Add evidence photos"
            className={inputClassName}
          />
        </Field>
        <p className="text-xs text-slate-500">
          Photos help a moderator check what happened. JPEG, PNG or WebP, up to 5 MB each.
        </p>
        {evidence.length > 0 ? (
          <ul className="space-y-2">
            {evidence.map((item, index) => (
              <li key={`${item.file.name}-${index}`} className="flex items-center gap-2 text-sm">
                <span className="min-w-0 flex-1 truncate">{item.file.name}</span>
                {item.status === 'uploaded' ? (
                  <span className="text-emerald-700">Uploaded</span>
                ) : item.status === 'failed' ? (
                  <>
                    <span className="text-red-700">{item.error ?? 'Upload failed.'}</span>
                    <button
                      type="button"
                      onClick={() => void uploadOne(index)}
                      className="shrink-0 rounded-lg border border-slate-300 px-3 py-1 text-sm font-medium text-slate-700 hover:bg-slate-100"
                    >
                      Retry
                    </button>
                  </>
                ) : item.status === 'uploading' ? (
                  <span className="text-slate-600">Uploading…</span>
                ) : (
                  <span className="text-slate-600">Ready</span>
                )}
              </li>
            ))}
          </ul>
        ) : null}
        {evidence.some((item) => item.status === 'pending' || item.status === 'failed') ? (
          <button
            type="button"
            onClick={() => void uploadAll()}
            className="rounded-lg bg-cyan-700 px-4 py-2 text-sm font-semibold text-white hover:bg-cyan-800"
          >
            Upload evidence
          </button>
        ) : null}
        {uploaded > 0 || failed > 0 ? (
          <p className="text-sm text-slate-600" role="status">
            {uploaded} of {evidence.length} photo{evidence.length === 1 ? '' : 's'} uploaded.
            {failed > 0 ? ` ${failed} failed — retry only re-uploads the failed photo.` : ''}
          </p>
        ) : null}
      </div>
    );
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
