import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { ApiError, usersApi } from '../lib/api';
import { useAuth } from '../lib/auth';
import {
  Alert,
  AuthCard,
  Field,
  SubmitButton,
  inputClassName,
  PasswordInput,
} from '../components/ui';
import ResendVerification from '../components/ResendVerification';

/** Registration (blueprint §5.1): name, email, password and
 * acceptance of the Terms and Privacy Policy. */
export default function RegisterPage(): React.ReactElement {
  const { user, register, refreshUser } = useAuth();
  const navigate = useNavigate();
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [registeredEmail, setRegisteredEmail] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const checkInFlight = useRef(false);

  // While the "Check your email" screen is showing, quietly ask the
  // server every few seconds whether the link has been tapped yet —
  // in this tab, another tab, or on their phone. The moment the
  // email is verified, open Browse by itself; the person waiting on
  // this page does not have to click anything. Polling stops when
  // the page is left or the session has expired.
  useEffect(() => {
    if (registeredEmail === null || sessionExpired) return;
    let cancelled = false;

    async function checkVerified(): Promise<void> {
      if (checkInFlight.current) return;
      checkInFlight.current = true;
      try {
        const me = await usersApi.getMe();
        if (cancelled) return;
        if (me.emailVerified) {
          await refreshUser();
          if (!cancelled) void navigate('/browse', { replace: true });
        }
      } catch (error) {
        // A 401 means the session is gone (expired or logged out
        // elsewhere): stop polling and say so plainly. Any other
        // failure (for example a brief network drop) is ignored and
        // the next check tries again.
        if (!cancelled && error instanceof ApiError && error.status === 401) {
          setSessionExpired(true);
        }
      } finally {
        checkInFlight.current = false;
      }
    }

    void checkVerified();
    const timer = window.setInterval(() => void checkVerified(), 4000);
    // Coming back from the email app: check right away instead of
    // waiting for the next interval.
    function onVisible(): void {
      if (document.visibilityState === 'visible') void checkVerified();
    }
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [registeredEmail, sessionExpired, navigate, refreshUser]);

  if (user !== null && registeredEmail === null) return <Navigate to="/browse" replace />;

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setErrors({});
    setGeneralError(null);
    setBusy(true);
    try {
      await register({ displayName, email, password, acceptTerms });
      setRegisteredEmail(email);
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

  if (registeredEmail !== null) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <AuthCard
          title="Check your email"
          description="We have emailed you a verification link. Please open it to verify your email — that is the last step before you can borrow and lend."
        >
          <ol className="list-decimal space-y-3 pl-5 text-sm text-slate-700">
            <li>
              Open the email we just sent to <strong>{registeredEmail}</strong>.
            </li>
            <li>Tap the link inside it. It confirms this email is really yours.</li>
            <li>Then you can add your items and borrow from neighbours.</li>
          </ol>
          <p className="mt-4 text-sm text-slate-600">
            Cannot find the email? Check the <strong>spam</strong> or <strong>junk</strong> folder —
            it sometimes lands there. The link works for 24 hours.
          </p>
          {sessionExpired ? (
            <div className="mt-4">
              <Alert kind="error">
                You have been logged out, so this page can no longer check for you. Log in again —
                if you already tapped the link in the email, your email is verified and you can
                start right away.
              </Alert>
              <Link
                to="/login"
                className="mt-3 block rounded-lg bg-cyan-700 px-4 py-2.5 text-center text-sm font-semibold text-white hover:bg-cyan-800"
              >
                Log in
              </Link>
            </div>
          ) : (
            <>
              <p className="mt-4 flex items-center gap-2 text-sm text-slate-600" role="status">
                <span
                  className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-cyan-700"
                  aria-hidden="true"
                />
                Waiting for you to tap the link… As soon as your email is verified, this page will
                open Browse by itself. You do not need to click anything here.
              </p>
              <ResendVerification className="mt-4 block" />
            </>
          )}
          <p className="mt-4 text-sm text-slate-600">
            Typed the wrong email?{' '}
            <Link to="/profile" className="font-medium text-cyan-700 hover:underline">
              Change it in your profile
            </Link>
            .
          </p>
          <Link
            to="/browse"
            className="mt-6 block rounded-lg bg-cyan-700 px-4 py-2.5 text-center text-sm font-semibold text-white hover:bg-cyan-800"
          >
            Browse items while you wait
          </Link>
        </AuthCard>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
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
          <Field
            label="Password"
            error={errors.password}
            hint="Use upper and lower case letters, a number and a special character."
          >
            <PasswordInput
              autoComplete="new-password"
              placeholder="At least 8 characters"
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
