import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { ApiError, usersApi } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Alert, AuthCard, Field, SubmitButton, inputClassName } from '../components/ui';

/** Account deletion request (blueprint §5.1, §12.6): requires the
 * password, records the request, marks the account deletion-pending
 * and logs the user out everywhere. */
export default function DeleteAccountPage(): React.ReactElement {
  const { user, loading, logout } = useAuth();
  const [password, setPassword] = useState('');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
        <p className="text-sm text-slate-600" role="status">
          Loading…
        </p>
      </div>
    );
  }
  if (user === null) return <Navigate to="/login" replace />;

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setErrors({});
    setGeneralError(null);
    setBusy(true);
    try {
      await usersApi.requestDeletion({ password, reason: reason === '' ? undefined : reason });
      await logout();
    } catch (error) {
      if (error instanceof ApiError) {
        const fieldErrors: Record<string, string> = {};
        for (const detail of error.details) fieldErrors[detail.field] = detail.message;
        setErrors(fieldErrors);
        if (Object.keys(fieldErrors).length === 0) setGeneralError(error.message);
      } else {
        setGeneralError('Something went wrong. Please try again.');
      }
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
      <AuthCard
        title="Request account deletion"
        description="This marks your account as pending deletion and logs you out everywhere. Your listings and booking history are kept for the community record until an admin completes the deletion. This cannot be undone from this page."
      >
        <form onSubmit={(event) => void onSubmit(event)} className="space-y-4" noValidate>
          {generalError ? <Alert kind="error">{generalError}</Alert> : null}
          <Field label="Confirm with your password" error={errors.password}>
            <input
              className={inputClassName}
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={busy}
              required
            />
          </Field>
          <Field label="Reason (optional)" error={errors.reason}>
            <textarea
              className={inputClassName}
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              disabled={busy}
              placeholder="Tell us why you are leaving (optional)."
            />
          </Field>
          <SubmitButton busy={busy}>Request deletion</SubmitButton>
        </form>
        <p className="mt-6 text-center text-sm text-slate-600">
          <Link to="/profile" className="font-medium text-cyan-700 hover:underline">
            Back to profile
          </Link>
        </p>
      </AuthCard>
    </div>
  );
}
