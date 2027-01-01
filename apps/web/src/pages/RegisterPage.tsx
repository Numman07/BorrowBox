import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import {
  Alert,
  AuthCard,
  Field,
  SubmitButton,
  inputClassName,
  PasswordInput,
} from '../components/ui';

/** Registration (blueprint §5.1): name, email, password and
 * acceptance of the Terms and Privacy Policy. */
export default function RegisterPage(): React.ReactElement {
  const { user, register } = useAuth();
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (user !== null) return <Navigate to="/profile" replace />;

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setErrors({});
    setGeneralError(null);
    setBusy(true);
    try {
      await register({ displayName, email, password, acceptTerms });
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
        title="Create your account"
        description="Borrow and lend with your neighbours. Your email is never shown publicly."
      >
        <form onSubmit={(event) => void onSubmit(event)} className="space-y-4" noValidate>
          {generalError ? <Alert kind="error">{generalError}</Alert> : null}
          <Field label="Display name" error={errors.displayName}>
            <input
              className={inputClassName}
              type="text"
              autoComplete="name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              disabled={busy}
              placeholder="Your name, e.g. Ayesha Rahman"
              required
            />
          </Field>
          <Field label="Email" error={errors.email}>
            <input
              className={inputClassName}
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={busy}
              placeholder="you@example.com"
              required
            />
          </Field>
          <Field label="Password (at least 12 characters)" error={errors.password}>
            <PasswordInput
              autoComplete="new-password"
              value={password}
              onChange={setPassword}
              disabled={busy}
            />
          </Field>
          <div>
            <label className="flex items-start gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-cyan-700"
                checked={acceptTerms}
                onChange={(e) => setAcceptTerms(e.target.checked)}
                disabled={busy}
              />
              <span>
                I accept the Terms and Privacy Policy. I understand my email is used only for
                account messages and is never shown publicly.
              </span>
            </label>
            {errors.acceptTerms ? (
              <p className="mt-1 text-sm text-red-600" role="alert">
                {errors.acceptTerms}
              </p>
            ) : null}
          </div>
          <SubmitButton busy={busy}>Create account</SubmitButton>
          <p className="text-center text-sm text-slate-600">
            Next step: we email you a verification link. Click it, then you can borrow and lend.
          </p>
        </form>
        <p className="mt-6 text-center text-sm text-slate-600">
          Already have an account?{' '}
          <Link to="/login" className="font-medium text-cyan-700 hover:underline">
            Log in
          </Link>
        </p>
      </AuthCard>
    </div>
  );
}
