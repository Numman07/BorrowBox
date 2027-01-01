import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, identityApi, type MyIdentityStatus } from '../lib/api';
import { useAuth } from '../lib/auth';
import PhotoPicker from './PhotoPicker';

/** Green badge shown wherever a member's ID is verified. */
export function IdVerifiedBadge(): React.ReactElement {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
      <svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor" className="h-3.5 w-3.5">
        <path
          fillRule="evenodd"
          d="M10 1.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17Zm3.7 6.3a1 1 0 0 0-1.4-1.4L8.5 10.2 6.7 8.4a1 1 0 1 0-1.4 1.4l2.5 2.5a1 1 0 0 0 1.4 0l4.5-4.5Z"
          clipRule="evenodd"
        />
      </svg>
      ID verified
    </span>
  );
}

/**
 * Profile section: verify your identity (NID) to borrow.
 * Listing items never needs this. An admin reviews the photos
 * manually — it is not instant.
 */
export default function IdentityVerificationSection(): React.ReactElement {
  const { user, refreshUser } = useAuth();
  const [status, setStatus] = useState<MyIdentityStatus | null>(null);
  const [front, setFront] = useState<File | null>(null);
  const [back, setBack] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void identityApi
      .getMine()
      .then((result) => {
        if (!cancelled) setStatus(result);
      })
      .catch(() => {
        // Secondary section: leave the loading note.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function onSubmit(): Promise<void> {
    if (front === null) return;
    setBusy(true);
    setError(null);
    try {
      const result = await identityApi.submit(front, back);
      setStatus(result);
      setFront(null);
      setBack(null);
      setSent(true);
      await refreshUser();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Upload failed. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      id="identity-verification"
      aria-labelledby="identity-heading"
      className="mt-6 scroll-mt-24 rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
    >
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="identity-heading" className="text-lg font-semibold">
          Identity verification
        </h2>
        {status?.status === 'APPROVED' ? <IdVerifiedBadge /> : null}
        {status?.status === 'PENDING' ? (
          <span className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-700">
            Waiting for review
          </span>
        ) : null}
        {status?.status === 'REJECTED' ? (
          <span className="rounded-full border border-red-300 bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-700">
            Not approved
          </span>
        ) : null}
        {status?.status === 'NOT_SUBMITTED' ? (
          <span className="rounded-full border border-red-300 bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-700">
            ID: not verified
          </span>
        ) : null}
      </div>

      {status === null ? (
        <p className="mt-2 text-sm text-slate-600" role="status">
          Loading…
        </p>
      ) : status.status === 'APPROVED' ? (
        <p className="mt-2 text-sm text-slate-700">
          Your ID is verified. You can borrow items, and other members see an “ID verified” badge on
          your profile. Your NID photo is never shown publicly.
        </p>
      ) : (
        <>
          <p className="mt-2 text-sm text-slate-700">
            To <strong>borrow</strong> items, we need to verify your identity once. Listing your own
            items does not need this. An admin checks your NID photo by hand, so approval is not
            instant — usually within a day.
          </p>
          {status.status === 'PENDING' ? (
            <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              We have your photo and it is waiting for review. We will notify you here and by email
              when it is done. Sent a blurry photo? You can send a clearer one below — the wait
              starts again.
            </p>
          ) : null}
          {status.status === 'REJECTED' ? (
            <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              We could not verify your ID
              {status.rejectionReason !== null ? <>: {status.rejectionReason}</> : '.'} Please send
              a clearer photo below.
            </p>
          ) : null}
          {sent ? (
            <p className="mt-3 text-sm font-medium text-emerald-700" role="status">
              Sent. Your ID photo is now waiting for review.
            </p>
          ) : null}
          {user !== null && !user.emailVerified ? (
            <p className="mt-3 text-sm text-slate-700">
              First confirm your email address above, then come back here.
            </p>
          ) : (
            <div className="mt-4 space-y-4">
              <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-700">
                <li>Take a clear photo of the front of your NID card.</li>
                <li>All four corners should be visible, with no glare.</li>
                <li>Only the admin can see it. It is never shown to other members.</li>
              </ol>
              <PhotoPicker
                id="nid-front"
                label="Front of your NID card"
                multiple={false}
                maxPhotos={1}
                files={front !== null ? [front] : []}
                onChange={(files) => setFront(files[0] ?? null)}
              />
              <PhotoPicker
                id="nid-back"
                label="Back of your NID card (optional)"
                multiple={false}
                maxPhotos={1}
                files={back !== null ? [back] : []}
                onChange={(files) => setBack(files[0] ?? null)}
              />
              {error !== null ? (
                <p className="text-sm text-red-600" role="alert">
                  {error}
                </p>
              ) : null}
              <button
                type="button"
                onClick={() => void onSubmit()}
                disabled={busy || front === null}
                className="rounded-lg bg-cyan-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-cyan-800 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {busy ? 'Sending…' : 'Send for verification'}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

const REMINDER_DISMISSED_KEY = 'borrowbox-id-reminder-dismissed';

/**
 * Gentle reminder after account creation / login for members
 * whose ID is not verified yet. Never blocks browsing or
 * listing — borrowing is the only thing that needs it.
 */
export function IdentityReminder(): React.ReactElement | null {
  const { user } = useAuth();
  const [dismissed, setDismissed] = useState(
    () => sessionStorage.getItem(REMINDER_DISMISSED_KEY) === '1',
  );
  const [status, setStatus] = useState<MyIdentityStatus | null>(null);

  useEffect(() => {
    if (user === null || dismissed) return;
    let cancelled = false;
    void identityApi
      .getMine()
      .then((result) => {
        if (!cancelled) setStatus(result);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [user, dismissed]);

  if (user === null || dismissed || status === null || status.status === 'APPROVED') return null;

  return (
    <div className="border-b border-amber-200 bg-amber-50">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-sm text-amber-900 sm:px-6">
        <p className="min-w-0 flex-1">
          {status.status === 'PENDING' ? (
            <>
              <strong>Your ID is being checked.</strong> We will notify you when it is verified —
              then you can borrow items.
            </>
          ) : (
            <>
              <strong>Verify your ID to borrow items.</strong> It takes a minute now, or do it later
              from your profile. Browsing and listing work without it.
            </>
          )}
        </p>
        {status.status !== 'PENDING' ? (
          <Link
            to="/profile#identity-verification"
            className="shrink-0 rounded-lg bg-cyan-700 px-4 py-2 font-semibold text-white hover:bg-cyan-800"
          >
            Verify now
          </Link>
        ) : null}
        <button
          type="button"
          aria-label="Dismiss ID verification reminder"
          onClick={() => {
            sessionStorage.setItem(REMINDER_DISMISSED_KEY, '1');
            setDismissed(true);
          }}
          className="shrink-0 rounded-lg border border-amber-300 px-3 py-2 font-medium hover:bg-amber-100"
        >
          Later
        </button>
      </div>
    </div>
  );
}
