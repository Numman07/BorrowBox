import { cloneElement, useId } from 'react';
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
    <div className="mx-auto w-full max-w-md rounded-xl border border-slate-200 bg-white px-6 py-8 shadow-sm sm:px-8">
      <h1 className="text-2xl font-bold">{title}</h1>
      {description ? <p className="mt-2 text-sm text-slate-600">{description}</p> : null}
      <div className="mt-6">{children}</div>
    </div>
  );
}

export function Field({
  label,
  error,
  children,
}: {
  label: string;
  error?: string;
  /** A single input, select or textarea. Field gives it a stable id
   * and wires the label to it, so screen readers (and clicking the
   * label) focus the control. */
  children: ReactElement<{ id?: string }>;
}): React.ReactElement {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-slate-700">
        {label}
      </label>
      <div className="mt-1">{cloneElement(children, { id })}</div>
      {error ? (
        <p className="mt-1 text-sm text-red-600" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export const inputClassName =
  'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm shadow-sm focus:border-cyan-700 focus:outline-2 focus:outline-cyan-700 disabled:bg-slate-100';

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
    <div className={`rounded-lg border px-4 py-3 text-sm ${classes}`} role="alert">
      {children}
    </div>
  );
}

export function SubmitButton({
  busy,
  children,
}: {
  busy: boolean;
  children: ReactNode;
}): React.ReactElement {
  return (
    <button
      type="submit"
      disabled={busy}
      className="w-full rounded-lg bg-cyan-700 px-5 py-3 text-sm font-semibold text-white hover:bg-cyan-600 focus:outline-2 focus:outline-offset-2 focus:outline-cyan-700 disabled:cursor-not-allowed disabled:opacity-60"
    >
      {busy ? 'Please wait…' : children}
    </button>
  );
}
