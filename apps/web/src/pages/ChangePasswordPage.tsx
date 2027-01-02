import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { ApiError, usersApi } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Alert, AuthCard, Field, SubmitButton, PasswordInput } from '../components/ui';

/** Change password (blueprint §12.1): requires the current
 * password (re-authentication) and revokes other sessions. */
export default function ChangePasswordPage(): React.ReactElement {
  const { user, loading, refreshUser } = useAuth();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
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
    setDone(false);
    setBusy(true);
    try {
      await usersApi.changePassword({ currentPassword, newPassword });
      await refreshUser();
      setDone(true);
      setCurrentPassword('');
      setNewPassword('');
    } catch (error) {
      if (error instanceof ApiError) {
        const fieldErrors: Record<string, string> = {};
        for (const detail of error.details) fieldErrors[detail.field] = detail.message;
        setErrors(fieldErrors);
        if (Object.keys(fieldErrors).length === 0) setGeneralError(error.message);
      } else {
        setGeneralError('Something went wrong. Please try again.');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <AuthCard
        title="Change password"
        description="Your other sessions will be logged out. Your current session stays signed in."
      >
        {done ? <Alert kind="success">Your password has been changed.</Alert> : null}
        <form onSubmit={(event) => void onSubmit(event)} className="space-y-4" noValidate>
          {generalError ? <Alert kind="error">{generalError}</Alert> : null}
          <Field label="Current password" error={errors.currentPassword}>
            <PasswordInput
              autoComplete="current-password"
              value={currentPassword}
              onChange={setCurrentPassword}
              disabled={busy}
            />
          </Field>
          <Field
            label="New password"
            error={errors.newPassword}
            hint="Use upper and lower case letters, a number and a special character."
          >
            <PasswordInput
              autoComplete="new-password"
              placeholder="At least 8 characters"
              value={newPassword}
              onChange={setNewPassword}
              disabled={busy}
            />
          </Field>
          <SubmitButton busy={busy}>Change password</SubmitButton>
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
