import { useEffect, useState } from 'react';

/**
 * Toast feedback (blueprint §7.1).
 *
 * Success actions announce themselves in a small toast at the
 * top-right instead of staying silent or relying on an inline
 * alert the user may never scroll to. The region is aria-live
 * polite, so a screen reader announces the toast; toasts never
 * take focus and dismiss themselves after 4 seconds (or sooner
 * via the dismiss button). Errors keep using the inline Alert
 * next to the form that failed — a toast is only for success.
 *
 * Top-right, not bottom-right (correction B): the old
 * bottom-right toast covered the booking submit button on the
 * listing detail page while it was visible. The top-right
 * toast cannot cover a bottom-anchored action.
 *
 * `showToast` lives in lib/toast.ts so this file only exports
 * the component.
 */

interface ToastItem {
  id: number;
  message: string;
}

export function ToastHost(): React.ReactElement {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  useEffect(() => {
    let nextId = 1;
    const onToast = (event: Event): void => {
      const message = (event as CustomEvent<string>).detail;
      const id = nextId;
      nextId += 1;
      setToasts((current) => [...current, { id, message }]);
      window.setTimeout(() => {
        setToasts((current) => current.filter((toast) => toast.id !== id));
      }, 4000);
    };
    window.addEventListener('borrowbox:toast', onToast);
    return () => window.removeEventListener('borrowbox:toast', onToast);
  }, []);

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed right-4 top-4 z-50 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role="status"
          className="pointer-events-auto flex items-start justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 shadow-lg"
        >
          <span>{toast.message}</span>
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => setToasts((current) => current.filter((item) => item.id !== toast.id))}
            className="shrink-0 rounded px-1 text-base font-bold leading-none hover:bg-emerald-100 focus:outline-2 focus:outline-emerald-700"
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
