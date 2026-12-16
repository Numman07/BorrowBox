import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ApiError, accountApi } from '../lib/api';
import { Alert, AuthCard } from '../components/ui';

/** Confirm an email change from the link sent to the new
 * mailbox (Phase 11.1). */
export default function ConfirmEmailChangePage(): React.ReactElement {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const [state, setState] = useState<'pending' | 'done' | 'error'>('pending');
  const [message, setMessage] = useState('');
  const started = useRef(false);

  useEffect(() => {
    if (token === '' || started.current) return;
    started.current = true;
    // Remove the sensitive token from the visible URL/history.
    window.history.replaceState(null, '', window.location.pathname);
    void accountApi
      .confirmEmailChange(token)
      .then((res) => {
        setMessage(res.message);
        setState('done');
      })
      .catch((error: unknown) => {
        setMessage(
          error instanceof ApiError
            ? error.message
            : 'This confirmation link is invalid or has expired.',
        );
        setState('error');
      });
  }, [token]);

  return (
    <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
      <AuthCard title="Confirm your new email">
        {token === '' ? (
          <Alert kind="error">This confirmation link is missing its token.</Alert>
        ) : state === 'pending' ? (
          <p className="text-sm text-slate-600" role="status">
            Confirming your new email…
          </p>
        ) : state === 'done' ? (
          <>
            <Alert kind="success">{message}</Alert>
            <p className="mt-4 text-sm text-slate-600">
              <Link to="/login" className="font-medium text-cyan-700 hover:underline">
                Log in with the new address
              </Link>
            </p>
          </>
        ) : (
          <Alert kind="error">{message}</Alert>
        )}
      </AuthCard>
    </div>
  );
}
