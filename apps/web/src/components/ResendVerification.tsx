import { useEffect, useRef, useState } from 'react';
import { ApiError, authApi } from '../lib/api';

/**
 * "Send the email again" button with a plain cooldown, so people
 * are not left guessing whether anything happened.
 */
export default function ResendVerification({
  className,
}: {
  className?: string;
}): React.ReactElement {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const timer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearInterval(timer.current);
    },
    [],
  );

  async function onResend(): Promise<void> {
    setBusy(true);
    setMessage(null);
    try {
      await authApi.resendVerification();
      setMessage('Sent. Check your inbox — and the spam folder, just in case.');
      setCooldown(60);
      timer.current = window.setInterval(() => {
        setCooldown((current) => {
          if (current <= 1 && timer.current !== null) {
            window.clearInterval(timer.current);
            timer.current = null;
            return 0;
          }
          return current - 1;
        });
      }, 1000);
    } catch (error) {
      setMessage(
        error instanceof ApiError
          ? error.message
          : 'Could not send the email. Please try again in a minute.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className={className}>
      <button
        type="button"
        disabled={busy || cooldown > 0}
        onClick={() => void onResend()}
        className="rounded-lg border border-cyan-700 px-4 py-2 text-sm font-semibold text-cyan-800 hover:bg-cyan-50 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {busy
          ? 'Sending…'
          : cooldown > 0
            ? `Send again in ${cooldown} seconds`
            : 'Send the email again'}
      </button>
      {message !== null ? (
        <span className="mt-2 block text-sm" role="status">
          {message}
        </span>
      ) : null}
    </span>
  );
}
