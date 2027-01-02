import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ApiError, authApi } from '../lib/api';
import { Alert, AuthCard, Field, SubmitButton, PasswordInput } from '../components/ui';

/** Reset password (blueprint §5.1): single-use token from the
 * email link, then a new password. */
export default function ResetPasswordPage(): React.ReactElement {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';
  useEffect(() => {
    window.history.replaceState(null, '', window.location.pathname);
  }, []);
  const [newPassword, setNewPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setErrors({});
    setGeneralError(null);
    setBusy(true);
    try {
      await authApi.resetPassword({ token, newPassword });
      setDone(true);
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
      <AuthCard title="Choose a new password" description="Choose a new password for your account.">
        {token === '' ? (
          <Alert kind="error">
            This reset link is missing its token. Please request a new reset link from the{' '}
            <Link to="/forgot-password" className="font-medium underline">
              forgot password
            </Link>{' '}
            page.
          </Alert>
        ) : done ? (
          <Alert kind="success">
            Your password has been reset. Please{' '}
            <Link to="/login" className="font-medium underline">
              log in
            </Link>{' '}
            with your new password.
          </Alert>
        ) : (
          <form onSubmit={(event) => void onSubmit(event)} className="space-y-4" noValidate>
            {generalError ? <Alert kind="error">{generalError}</Alert> : null}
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
            <SubmitButton busy={busy}>Reset password</SubmitButton>
          </form>
        )}
      </AuthCard>
    </div>
  );
}
