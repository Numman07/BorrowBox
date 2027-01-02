import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { ApiError, usersApi, API_BASE_URL } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Alert, Field, SubmitButton, inputClassName } from '../components/ui';
import AccountSecurity from '../components/AccountSecurity';
import SafeImage from '../components/SafeImage';
import PhotoPicker from '../components/PhotoPicker';
import ResendVerification from '../components/ResendVerification';
import IdentityVerificationSection, { IdVerifiedBadge } from '../components/IdentityVerification';

/** The account owner's profile (blueprint §5.1, §11.2): private
 * details, email verification state, profile editing and avatar. */
export default function ProfilePage(): React.ReactElement {
  const { user, loading, refreshUser } = useAuth();
  const [displayName, setDisplayName] = useState('');
  const [bio, setBio] = useState('');
  const [approximateArea, setApproximateArea] = useState('');
  const [preferredContact, setPreferredContact] = useState('IN_APP');
  const [timezone, setTimezone] = useState('Asia/Dhaka');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [blocks, setBlocks] = useState<{ id: string; displayName: string }[] | null>(null);
  const initialized = useRef(false);

  useEffect(() => {
    if (user !== null && !initialized.current) {
      initialized.current = true;
      setDisplayName(user.displayName);
      setBio(user.profile.bio ?? '');
      setApproximateArea(user.profile.approximateArea ?? '');
      setPreferredContact(user.profile.preferredContact);
      setTimezone(user.profile.timezone);
    }
  }, [user]);

  // Admin may approve ID while this session is open: refetch on
  // load and when the tab regains focus so badges stay accurate.
  useEffect(() => {
    void refreshUser();
    const onFocus = (): void => void refreshUser();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refreshUser]);

  useEffect(() => {
    if (user === null) return;
    let cancelled = false;
    void usersApi
      .listBlocks()
      .then((result) => {
        if (!cancelled) setBlocks(result.items);
      })
      .catch(() => {
        // Blocked list is secondary on this page.
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <p className="text-sm text-slate-600" role="status">
          Loading your profile…
        </p>
      </div>
    );
  }
  if (user === null) return <Navigate to="/login" replace />;

  async function onSave(event: FormEvent): Promise<void> {
    event.preventDefault();
    setErrors({});
    setGeneralError(null);
    setSaved(false);
    setBusy(true);
    try {
      await usersApi.updateProfile({
        displayName,
        bio,
        approximateArea,
        preferredContact,
        timezone,
      });
      await refreshUser();
      setSaved(true);
    } catch (error) {
      if (error instanceof ApiError) {
        const fieldErrors: Record<string, string> = {};
        for (const detail of error.details) fieldErrors[detail.field] = detail.message;
        setErrors(fieldErrors);
        if (Object.keys(fieldErrors).length === 0) setGeneralError(error.message);
      } else {
        setGeneralError('Something went wrong. Please try again.');
      }
    } finally {
      setBusy(false);
    }
  }

  function onAvatarSelect(file: File | null): void {
    setAvatarFile(file);
    setAvatarError(null);
    if (file !== null) {
      const reader = new FileReader();
      reader.onload = () => setAvatarPreview(reader.result as string);
      reader.readAsDataURL(file);
    } else {
      setAvatarPreview(null);
    }
  }

  async function onAvatarUpload(): Promise<void> {
    if (avatarFile === null) return;
    setAvatarError(null);
    setAvatarBusy(true);
    try {
      await usersApi.uploadAvatar(avatarFile);
      await refreshUser();
      setAvatarFile(null);
      setAvatarPreview(null);
    } catch (error) {
      setAvatarError(
        error instanceof ApiError ? error.message : 'Upload failed. Please try again.',
      );
    } finally {
      setAvatarBusy(false);
    }
  }

  const avatarSrc =
    avatarPreview ??
    (user.profile.avatarUrl !== null ? `${API_BASE_URL}${user.profile.avatarUrl}` : null);

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <div className="w-full">
        <h1 className="text-2xl font-bold">Your profile</h1>
        <p className="mt-2 text-sm text-slate-600">
          Signed in as <span className="font-medium text-slate-900">{user.email}</span>
        </p>

        <div className="mt-6 space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span
              className={
                user.status === 'ACTIVE'
                  ? 'rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1 font-semibold text-emerald-700'
                  : 'rounded-full border border-red-300 bg-red-50 px-3 py-1 font-semibold text-red-700'
              }
            >
              Account: {user.status}
            </span>
            <span
              className={
                user.emailVerified
                  ? 'rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1 font-semibold text-emerald-700'
                  : 'rounded-full border border-red-300 bg-red-50 px-3 py-1 font-semibold text-red-700'
              }
            >
              Email: {user.emailVerified ? 'verified' : 'not verified'}
            </span>
            {user.idVerified ? (
              <IdVerifiedBadge />
            ) : (
              <span className="rounded-full border border-red-300 bg-red-50 px-3 py-1 font-semibold text-red-700">
                ID: not verified
              </span>
            )}
            <span className="rounded-full border border-slate-200 bg-white px-3 py-1 font-medium">
              Member since {new Date(user.createdAt).toLocaleDateString()}
            </span>
          </div>
          {!user.emailVerified ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-4 text-sm text-amber-900">
              <p className="text-base font-semibold">One step left: confirm your email</p>
              <p className="mt-1">
                We sent a link to <strong>{user.email}</strong>. Open that email and tap the link —
                then you can add items and borrow from neighbours.
              </p>
              <p className="mt-1">Cannot find it? Check the spam folder.</p>
              <ResendVerification className="mt-3 block" />
              <p className="mt-3">
                Wrong email address?{' '}
                <a href="#email-change-heading" className="font-medium underline">
                  Change it below
                </a>
                .
              </p>
            </div>
          ) : null}
        </div>

        <section
          aria-labelledby="avatar-heading"
          className="mt-8 rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
        >
          <h2 id="avatar-heading" className="text-lg font-semibold">
            Profile photo
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Optional. JPEG, PNG or WebP, up to 5 MB. Shown on your public profile.
          </p>
          <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-start">
            {avatarSrc !== null ? (
              <SafeImage
                src={avatarSrc}
                fallbackLabel={user.displayName}
                alt="Your profile photo"
                className="h-20 w-20 rounded-full object-cover"
              />
            ) : (
              <span
                className="flex h-20 w-20 items-center justify-center rounded-full bg-slate-200 text-2xl font-bold text-slate-500"
                aria-hidden="true"
              >
                {user.displayName.charAt(0).toUpperCase()}
              </span>
            )}
            <div className="min-w-0 flex-1">
              {avatarSrc !== null && avatarFile === null ? (
                <label
                  htmlFor="avatar-photo-input"
                  className="inline-block cursor-pointer rounded-lg border border-cyan-700 px-4 py-2 text-sm font-semibold text-cyan-800 hover:bg-cyan-50"
                >
                  Change profile picture
                  <input
                    id="avatar-photo-input"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="sr-only"
                    onChange={(event) => onAvatarSelect(event.target.files?.[0] ?? null)}
                  />
                </label>
              ) : (
                <PhotoPicker
                  id="avatar-photo"
                  label="Choose a profile photo"
                  multiple={false}
                  maxPhotos={1}
                  files={avatarFile !== null ? [avatarFile] : []}
                  onChange={(files) => onAvatarSelect(files[0] ?? null)}
                />
              )}
              {avatarFile !== null ? (
                <button
                  type="button"
                  onClick={() => void onAvatarUpload()}
                  disabled={avatarBusy}
                  className="mt-3 rounded-lg bg-cyan-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-cyan-800 disabled:opacity-60"
                >
                  {avatarBusy ? 'Uploading…' : 'Save this photo'}
                </button>
              ) : null}
            </div>
          </div>
          {avatarError ? (
            <p className="mt-3 text-sm text-red-600" role="alert">
              {avatarError}
            </p>
          ) : null}
        </section>

        <section
          aria-labelledby="edit-heading"
          className="mt-6 rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
        >
          <h2 id="edit-heading" className="text-lg font-semibold">
            Edit profile
          </h2>
          <form onSubmit={(event) => void onSave(event)} className="mt-4 space-y-4" noValidate>
            {generalError ? <Alert kind="error">{generalError}</Alert> : null}
            {saved ? <Alert kind="success">Your profile has been saved.</Alert> : null}
            <Field label="Display name" error={errors.displayName}>
              <input
                className={inputClassName}
                type="text"
                autoComplete="name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                disabled={busy}
              />
            </Field>
            <Field label="Short bio" error={errors.bio}>
              <textarea
                className={inputClassName}
                rows={3}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                disabled={busy}
              />
            </Field>
            <Field label="Approximate area (never an exact address)" error={errors.approximateArea}>
              <input
                className={inputClassName}
                type="text"
                autoComplete="off"
                value={approximateArea}
                onChange={(e) => setApproximateArea(e.target.value)}
                disabled={busy}
                placeholder="e.g. Dhanmondi, Dhaka"
              />
            </Field>
            <Field label="Preferred contact" error={errors.preferredContact}>
              <select
                className={inputClassName}
                value={preferredContact}
                onChange={(e) => setPreferredContact(e.target.value)}
                disabled={busy}
              >
                <option value="IN_APP">In-app messages</option>
                <option value="EMAIL">Email</option>
                <option value="PHONE">Phone</option>
              </select>
            </Field>
            <Field label="Timezone" error={errors.timezone}>
              <input
                className={inputClassName}
                type="text"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                disabled={busy}
              />
            </Field>
            <SubmitButton busy={busy}>Save profile</SubmitButton>
          </form>
        </section>

        {blocks !== null && blocks.length > 0 ? (
          <section aria-labelledby="blocks-heading" className="mt-6">
            <h2 id="blocks-heading" className="text-lg font-semibold">
              Blocked members
            </h2>
            <ul className="mt-3 space-y-2 text-sm">
              {blocks.map((blockedUser) => (
                <li key={blockedUser.id} className="flex items-center justify-between gap-3">
                  <span>{blockedUser.displayName}</span>
                  <button
                    type="button"
                    className="rounded-lg border border-slate-300 px-3 py-1.5 font-medium hover:bg-slate-50"
                    onClick={() => {
                      void usersApi
                        .unblock(blockedUser.id)
                        .then(() =>
                          setBlocks((current) =>
                            (current ?? []).filter((item) => item.id !== blockedUser.id),
                          ),
                        )
                        .catch(() => undefined);
                    }}
                  >
                    Unblock {blockedUser.displayName}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <IdentityVerificationSection />

        <AccountSecurity role={user.role} />

        <nav
          aria-label="Account settings"
          className="bb-surface mt-6 rounded-2xl border border-orange-200/70 p-2"
        >
          <ul className="grid gap-2 sm:grid-cols-3">
            <li>
              <Link
                to="/profile/password"
                className="group flex min-h-12 items-center gap-2.5 rounded-xl border border-orange-200 bg-white/80 px-3 py-2 shadow-[inset_0_1px_0_#ffffff,0_10px_22px_-18px_rgb(124_45_18/0.55)] transition hover:-translate-y-0.5 hover:border-orange-300 focus-visible:outline-3 focus-visible:outline-orange-500/50"
              >
                <span
                  aria-hidden="true"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-cyan-700 text-white"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="h-4 w-4"
                  >
                    <rect x="4" y="11" width="16" height="10" rx="2" />
                    <path d="M8 11V7a4 4 0 0 1 8 0v4" />
                  </svg>
                </span>
                <span className="min-w-0 flex-1 text-sm font-semibold text-slate-900">
                  Change password
                </span>
                <span
                  aria-hidden="true"
                  className="text-base font-semibold text-orange-600 transition group-hover:translate-x-0.5"
                >
                  ›
                </span>
              </Link>
            </li>
            <li>
              <Link
                to={`/users/${user.id}`}
                className="group flex min-h-12 items-center gap-2.5 rounded-xl border border-orange-200 bg-white/80 px-3 py-2 shadow-[inset_0_1px_0_#ffffff,0_10px_22px_-18px_rgb(124_45_18/0.55)] transition hover:-translate-y-0.5 hover:border-orange-300 focus-visible:outline-3 focus-visible:outline-orange-500/50"
              >
                <span
                  aria-hidden="true"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-cyan-700 text-white"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="h-4 w-4"
                  >
                    <circle cx="12" cy="8" r="4" />
                    <path d="M4 21c0-4 3.6-6 8-6s8 2 8 6" />
                  </svg>
                </span>
                <span className="min-w-0 flex-1 text-sm font-semibold text-slate-900">
                  View your public profile
                </span>
                <span
                  aria-hidden="true"
                  className="text-base font-semibold text-orange-600 transition group-hover:translate-x-0.5"
                >
                  ›
                </span>
              </Link>
            </li>
            <li>
              <Link
                to="/profile/delete"
                className="group flex min-h-12 items-center gap-2.5 rounded-xl border border-red-200 bg-red-50/80 px-3 py-2 shadow-[inset_0_1px_0_#ffffff,0_10px_22px_-18px_rgb(127_29_29/0.5)] transition hover:-translate-y-0.5 hover:border-red-300 focus-visible:outline-3 focus-visible:outline-red-500/50"
              >
                <span
                  aria-hidden="true"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-red-700 text-white shadow-[inset_0_1.5px_0_rgb(255_255_255/0.7),inset_0_-1.5px_0_rgb(69_10_10/0.6),0_12px_24px_-10px_rgb(185_28_28/0.9)]"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="h-4 w-4"
                  >
                    <path d="M4 7h16" />
                    <path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
                    <path d="M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13" />
                  </svg>
                </span>
                <span className="min-w-0 flex-1 text-sm font-semibold text-red-800">
                  Request account deletion
                </span>
                <span
                  aria-hidden="true"
                  className="text-base font-semibold text-red-600 transition group-hover:translate-x-0.5"
                >
                  ›
                </span>
              </Link>
            </li>
          </ul>
        </nav>
      </div>
    </div>
  );
}
