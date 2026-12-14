/**
 * Show a toast (see components/Toast.tsx for the host).
 * Kept in its own module so Toast.tsx only exports the
 * component (react-refresh/only-export-components).
 */
export function showToast(message: string): void {
  window.dispatchEvent(new CustomEvent<string>('borrowbox:toast', { detail: message }));
}
