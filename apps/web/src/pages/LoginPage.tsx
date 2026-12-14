import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Alert, AuthCard, Field, SubmitButton, inputClassName } from '../components/ui';

/** Login (blueprint §5.1). Failures are one generic message, by design. */
export default function LoginPage(): React.ReactElement {
  const { user, login } = useAuth();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (user !== null) {
    const from = (location.state as { from?: string } | null)?.from ?? '/profile';
    return <Navigate to={from} replace />;
  }

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setErrors({});
    setGeneralError(null);
    setBusy(true);
    try {
      await login(email, password);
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
      <AuthCard title="Log in" description="Welcome back to BorrowBox.">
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
          <Field label="Password" error={errors.password}>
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
          <SubmitButton busy={busy}>Log in</SubmitButton>
        </form>
        <div className="mt-6 flex items-center justify-between text-sm">
          <Link to="/forgot-password" className="font-medium text-cyan-700 hover:underline">
            Forgot your password?
          </Link>
          <Link to="/register" className="font-medium text-cyan-700 hover:underline">
            Create an account
          </Link>
        </div>
      </AuthCard>
    </div>
  );
}
