import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { authApi } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Alert, AuthCard } from '../components/ui';
import ResendVerification from '../components/ResendVerification';

/** Email verification: the token from the email link is verified
 * on load, then the person is told plainly what to do next. */
export default function VerifyEmailPage(): React.ReactElement {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const [state, setState] = useState<'pending' | 'done' | 'error'>('pending');
  const started = useRef(false);
  const { user, refreshUser } = useAuth();

  useEffect(() => {
    window.history.replaceState(null, '', window.location.pathname);
    if (token === '' || started.current) return;
    started.current = true;
    void authApi
      .verifyEmail({ token })
      .then(() => {
        setState('done');
        // Refresh the auth context so the profile page no longer
        // shows the pre-verification state.
        return refreshUser();
      })
      .catch(() => {
        setState('error');
      });
  }, [token, refreshUser]);

  return (
    <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
      <AuthCard title="Confirm your email">
        {token === '' ? (
          <>
            <Alert kind="error">
              This link is incomplete. Please open the newest email from BorrowBox and tap the link
              inside it.
            </Alert>
            {user !== null ? (
              <ResendVerification className="mt-4 block" />
            ) : (
              <p className="mt-4 text-sm text-slate-600">
                <Link to="/login" className="font-medium text-cyan-700 hover:underline">
                  Log in
                </Link>{' '}
                and we can send you a fresh link.
              </p>
            )}
          </>
        ) : state === 'pending' ? (
          <p className="text-sm text-slate-600" role="status">
            Confirming your email, one moment…
          </p>
        ) : state === 'done' ? (
          <>
            <Alert kind="success">Your email has been verified. You can now borrow and lend.</Alert>
            <div className="mt-5 space-y-3">
              <Link
                to="/browse"
                className="block rounded-lg bg-cyan-700 px-4 py-2.5 text-center text-sm font-semibold text-white hover:bg-cyan-800"
              >
                Start browsing
              </Link>
              <Link
                to="/listings/new"
                className="block rounded-lg border border-cyan-700 px-4 py-2.5 text-center text-sm font-semibold text-cyan-800 hover:bg-cyan-50"
              >
                Add your first item
              </Link>
            </div>
          </>
        ) : (
          <>
            <Alert kind="error">
              This link has expired or was already used. That is fine — get a fresh one below.
            </Alert>
            {user !== null ? (
              <>
                <p className="mt-4 text-sm text-slate-600">
                  We will send a new link to <strong>{user.email}</strong>. Check the spam folder if
                  it does not arrive in a minute.
                </p>
                <ResendVerification className="mt-3 block" />
              </>
            ) : (
              <p className="mt-4 text-sm text-slate-600">
                <Link to="/login" className="font-medium text-cyan-700 hover:underline">
                  Log in
                </Link>{' '}
                first, then tap "Send the email again" on your profile.
              </p>
            )}
          </>
        )}
      </AuthCard>
    </div>
  );
}
