import { cloneElement, useId, useState } from 'react';
import type { ReactElement, ReactNode } from 'react';

/** Shared form UI for the auth and profile pages (Phase 3). */

export function AuthCard({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}): React.ReactElement {
  return (
    <div className="bb-surface mx-auto w-full max-w-md rounded-[1.85rem] border border-orange-100 px-6 py-9 shadow-lift ring-1 ring-orange-900/[0.05] sm:px-9">
      <h1 className="text-[1.85rem] font-extrabold leading-tight tracking-tight text-slate-900">
        {title}
      </h1>
      {description ? <p className="mt-2 text-sm text-slate-600">{description}</p> : null}
      <div className="mt-6">{children}</div>
    </div>
  );
}

export function Field({
  label,
  error,
  hint,
  children,
}: {
  label: string;
  error?: string;
  hint?: string;
  /** A single input, select or textarea. Field gives it a stable id
   * and wires the label to it, so screen readers (and clicking the
   * label) focus the control. */
  children: ReactElement<{ id?: string }>;
}): React.ReactElement {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold text-slate-700">
        {label}
      </label>
      <div className="mt-1">{cloneElement(children, { id })}</div>
      {hint ? <p className="mt-1 text-xs text-slate-500">{hint}</p> : null}
      {error ? (
        <p className="mt-1 text-sm text-red-600" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export const inputClassName =
  'w-full rounded-2xl border border-orange-200/90 bg-white/85 px-4 py-3 text-base text-slate-900 shadow-[inset_0_1px_0_#fff,inset_0_2px_5px_rgb(124_45_18/0.07),0_10px_24px_-18px_rgb(124_45_18/0.5)] backdrop-blur transition duration-200 placeholder:text-slate-400 hover:border-orange-300 hover:bg-white focus:border-cyan-700 focus:bg-white focus:outline-none focus:ring-4 focus:ring-orange-500/20 disabled:bg-slate-100 sm:text-sm';

/**
 * Password input with a show/hide toggle (blueprint §7.2).
 * The toggle is a real button, keyboard-reachable, with
 * aria-pressed state; the field starts hidden every time.
 */
export function PasswordInput({
  id,
  autoComplete,
  value,
  onChange,
  disabled,
  placeholder,
}: {
  id?: string;
  autoComplete: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
}): React.ReactElement {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <input
        id={id}
        className={`${inputClassName} pr-16`}
        type={visible ? 'text' : 'password'}
        autoComplete={autoComplete}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        placeholder={placeholder}
        required
      />
      <button
        type="button"
        aria-pressed={visible}
        aria-label={visible ? 'Hide password' : 'Show password'}
        onClick={() => setVisible((v) => !v)}
        disabled={disabled}
        className="absolute inset-y-0 right-0 px-3 text-sm font-medium text-cyan-700 hover:underline focus:outline-2 focus:outline-cyan-700 disabled:opacity-50"
      >
        {visible ? 'Hide' : 'Show'}
      </button>
    </div>
  );
}

export function Alert({
  kind,
  children,
}: {
  kind: 'error' | 'success' | 'info';
  children: ReactNode;
}): React.ReactElement {
  const classes =
    kind === 'error'
      ? 'border-red-200 bg-red-50 text-red-800'
      : kind === 'success'
        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
        : 'border-cyan-200 bg-cyan-50 text-cyan-800';
  return (
    <div
      className={`rounded-2xl border px-4 py-3.5 text-sm leading-relaxed shadow-card ${classes}`}
      role="alert"
    >
      {children}
    </div>
  );
}

export function SubmitButton({
  busy,
  disabled,
  children,
}: {
  busy: boolean;
  /**
   * Disabled for a reason other than "submitting" (for example no
   * file chosen yet). The button keeps its real label — it must
   * not say "Please wait…" when nothing is happening (Phase 9
   * fix for the evidence-upload wart).
   */
  disabled?: boolean;
  children: ReactNode;
}): React.ReactElement {
  return (
    <button
      type="submit"
      disabled={busy || disabled === true}
      className="w-full bb-btn-gloss rounded-full bg-cyan-700 px-5 py-3.5 text-sm font-semibold text-white transition duration-200 hover:-translate-y-0.5 hover:bg-cyan-800 active:translate-y-0 focus:outline-none focus:ring-4 focus:ring-cyan-700/25 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:translate-y-0"
    >
      {busy ? 'Please wait…' : children}
    </button>
  );
}

/**
 * Skeleton placeholder (blueprint §7.1).
 *
 * A loading state that holds the shape of the content about to
 * arrive, so the page does not jump when the data lands. The
 * blocks are aria-hidden (the loading is announced by the
 * surrounding aria-live region instead) and the pulse animation
 * is disabled for users who prefer reduced motion (see
 * index.css).
 */
export function Skeleton({ className }: { className: string }): React.ReactElement {
  return (
    <div aria-hidden="true" className={`animate-pulse rounded-xl bg-slate-200/80 ${className}`} />
  );
}

export function ListingCardSkeleton(): React.ReactElement {
  return (
    <div className="overflow-hidden rounded-[1.65rem] border border-slate-200/80 bg-white shadow-card">
      <Skeleton className="aspect-[16/10] w-full" />
      <div className="space-y-2 p-4">
        <Skeleton className="h-5 w-3/4" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    </div>
  );
}
