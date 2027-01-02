import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApiError, savedApi } from '../lib/api';
import { useAuth } from '../lib/auth';
import { showToast } from '../lib/toast';

/**
 * Save / unsave toggle for a listing (blueprint §7.2).
 *
 * Guests are sent to the login page (the API would 401 anyway);
 * the button is hidden on the owner's own listings (their
 * listings live under My listings). The label always says what
 * will happen — "Save" or "Saved" — and the pressed state is
 * exposed with aria-pressed so a screen reader announces it.
 * A failed save (for example a LIMITED account) shows the API
 * message inline next to the button instead of failing silently.
 */
export default function SaveButton({
  listingId,
  listingTitle,
  initialSaved,
}: {
  listingId: string;
  listingTitle: string;
  initialSaved: boolean;
}): React.ReactElement {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [saved, setSaved] = useState(initialSaved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The parent may load the saved state after this button mounts
  // (the detail page loads the flag after the listing). Adjust the
  // state during render when the prop changes — the documented
  // React pattern for this, which keeps a toggle from fighting
  // the user's own tap: a toggle only changes local state, and
  // the parent prop does not change on toggle.
  const [prevInitialSaved, setPrevInitialSaved] = useState(initialSaved);
  if (initialSaved !== prevInitialSaved) {
    setPrevInitialSaved(initialSaved);
    setSaved(initialSaved);
  }

  if (user === null) {
    return (
      <button
        type="button"
        onClick={() => void navigate('/login')}
        className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition hover:border-cyan-700 hover:text-cyan-800 focus:outline-none focus:ring-4 focus:ring-cyan-700/20"
      >
        Log in to save
      </button>
    );
  }

  async function toggle(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      if (saved) {
        await savedApi.unsave(listingId);
        setSaved(false);
        showToast(`Removed "${listingTitle}" from your saved items.`);
      } else {
        await savedApi.save(listingId);
        setSaved(true);
        showToast(`Saved "${listingTitle}". Find it under Saved items.`);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save this listing.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <button
        type="button"
        aria-pressed={saved}
        disabled={busy}
        onClick={() => void toggle()}
        className={
          saved
            ? 'rounded-xl bg-cyan-700 px-4 py-2.5 text-sm font-semibold text-white shadow-card transition hover:bg-cyan-800 focus:outline-none focus:ring-4 focus:ring-cyan-700/25 disabled:cursor-not-allowed disabled:opacity-60'
            : 'rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition hover:border-cyan-700 hover:text-cyan-800 focus:outline-none focus:ring-4 focus:ring-cyan-700/20 disabled:cursor-not-allowed disabled:opacity-60'
        }
      >
        {busy ? 'Please wait…' : saved ? '✓ Saved' : 'Save'}
      </button>
      {error !== null ? (
        <p className="mt-1 text-sm text-red-600" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
