import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, authApi } from '../lib/api';
import { Alert, AuthCard, Field, SubmitButton, inputClassName } from '../components/ui';

/** Forgot password (blueprint §5.1, §11.6): the reply is the same
 * whether or not the email is registered, so it cannot be used to
 * test whether an address has an account. */
export default function ForgotPasswordPage(): React.ReactElement {
  const [email, setEmail] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setErrors({});
    setGeneralError(null);
    setBusy(true);
    try {
      await authApi.forgotPassword({ email });
      setSent(true);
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
    <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
      <AuthCard
        title="Forgot your password?"
        description="Enter your account email and we will send a reset link. The link expires in 1 hour and can only be used once."
      >
        {sent ? (
          <Alert kind="success">
            If an account exists for this email, a password reset link has been sent. Check your
            inbox — in local development, the link is written to the server outbox.
          </Alert>
        ) : (
          <form onSubmit={(event) => void onSubmit(event)} className="space-y-4" noValidate>
            {generalError ? <Alert kind="error">{generalError}</Alert> : null}
            <Field label="Email" error={errors.email}>
              <input
                className={inputClassName}
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={busy}
                required
              />
            </Field>
            <SubmitButton busy={busy}>Send reset link</SubmitButton>
          </form>
        )}
        <p className="mt-6 text-center text-sm text-slate-600">
          <Link to="/login" className="font-medium text-cyan-700 hover:underline">
            Back to log in
          </Link>
        </p>
      </AuthCard>
    </div>
  );
}
