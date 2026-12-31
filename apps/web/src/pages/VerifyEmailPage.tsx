import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ApiError, authApi } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Alert, AuthCard } from '../components/ui';

/** Email verification (blueprint §5.1): the token from the email
 * link is verified on load. */
export default function VerifyEmailPage(): React.ReactElement {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const [state, setState] = useState<'pending' | 'done' | 'error'>('pending');
  const [message, setMessage] = useState('');
  const started = useRef(false);
  const { refreshUser } = useAuth();

  useEffect(() => {
    window.history.replaceState(null, '', window.location.pathname);
    if (token === '' || started.current) return;
    started.current = true;
    void authApi
      .verifyEmail({ token })
      .then((res) => {
        setMessage(res.message);
        setState('done');
        // Refresh the auth context so the profile page no longer
        // shows the pre-verification state.
        return refreshUser();
      })
      .catch((error: unknown) => {
        setMessage(
          error instanceof ApiError
            ? error.message
            : 'The verification link is invalid or has expired.',
        );
        setState('error');
      });
  }, [token, refreshUser]);

  return (
    <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
      <AuthCard title="Verify your email">
        {token === '' ? (
          <Alert kind="error">
            This verification link is missing its token. Check the link in your email, or ask for a
            new one from your profile.
          </Alert>
        ) : state === 'pending' ? (
          <p className="text-sm text-slate-600" role="status">
            Verifying your email…
          </p>
        ) : state === 'done' ? (
          <>
            <Alert kind="success">{message}</Alert>
            <p className="mt-4 text-sm text-slate-600">
              <Link to="/login" className="font-medium text-cyan-700 hover:underline">
                Log in
              </Link>{' '}
              to start borrowing and lending.
            </p>
          </>
        ) : (
          <>
            <Alert kind="error">{message}</Alert>
            <p className="mt-4 text-sm text-slate-600">
              The link may have expired or already been used. You can request a new verification
              email from your{' '}
              <Link to="/profile" className="font-medium text-cyan-700 hover:underline">
                profile
              </Link>
              .
            </p>
          </>
        )}
      </AuthCard>
    </div>
  );
}
