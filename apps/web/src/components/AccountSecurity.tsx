import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { ApiError, accountApi, type MfaStatus, type NotificationPreferences } from '../lib/api';
import { Alert, Field, SubmitButton, inputClassName } from './ui';

/**
 * Phase 11 account workflows on the profile page: email
 * change with confirmation, staff MFA enrollment/challenge,
 * and opt-in notification email preferences.
 */
export default function AccountSecurity({ role }: { role: string }): React.ReactElement {
  const [pendingEmail, setPendingEmail] = useState<string | null>(null);
  const [newEmail, setNewEmail] = useState('');
  const [emailPassword, setEmailPassword] = useState('');
  const [emailMessage, setEmailMessage] = useState<string | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [emailBusy, setEmailBusy] = useState(false);

  const [mfa, setMfa] = useState<MfaStatus | null>(null);
  const [mfaPassword, setMfaPassword] = useState('');
  const [mfaSecret, setMfaSecret] = useState<string | null>(null);
  const [mfaUri, setMfaUri] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [mfaMessage, setMfaMessage] = useState<string | null>(null);
  const [mfaError, setMfaError] = useState<string | null>(null);
  const [mfaBusy, setMfaBusy] = useState(false);

  const [prefs, setPrefs] = useState<NotificationPreferences | null>(null);
  const [prefsMessage, setPrefsMessage] = useState<string | null>(null);

  const isStaff = role === 'ADMIN' || role === 'MODERATOR';

  useEffect(() => {
    void accountApi
      .emailChangeStatus()
      .then((result) => setPendingEmail(result.pendingEmail))
      .catch(() => undefined);
    void accountApi
      .notificationPreferences()
      .then(setPrefs)
      .catch(() => undefined);
    if (isStaff) {
      void accountApi
        .mfaStatus()
        .then(setMfa)
        .catch(() => undefined);
    }
  }, [isStaff]);

  async function onEmailChange(event: FormEvent): Promise<void> {
    event.preventDefault();
    setEmailBusy(true);
    setEmailError(null);
    setEmailMessage(null);
    try {
      const result = await accountApi.requestEmailChange(newEmail, emailPassword);
      setPendingEmail(result.pendingEmail);
      setEmailPassword('');
      setEmailMessage(
        'Confirmation link sent to the new address. Your current email stays active until you confirm.',
      );
    } catch (error) {
      setEmailError(error instanceof ApiError ? error.message : 'Could not request the change.');
    } finally {
      setEmailBusy(false);
    }
  }

  async function onMfaEnroll(event: FormEvent): Promise<void> {
    event.preventDefault();
    setMfaBusy(true);
    setMfaError(null);
    try {
      const result = await accountApi.mfaEnroll(mfaPassword);
      setMfaSecret(result.secret);
      setMfaUri(result.otpauthUri);
      setMfaPassword('');
      setMfaMessage('Add this secret to your authenticator app, then enter a code to confirm.');
    } catch (error) {
      setMfaError(error instanceof ApiError ? error.message : 'Could not start enrollment.');
    } finally {
      setMfaBusy(false);
    }
  }

  async function onMfaConfirm(event: FormEvent): Promise<void> {
    event.preventDefault();
    setMfaBusy(true);
    setMfaError(null);
    try {
      const result = await accountApi.mfaConfirm(mfaCode);
      setRecoveryCodes(result.recoveryCodes);
      setMfaCode('');
      setMfaSecret(null);
      setMfaUri(null);
      setMfaMessage('MFA is on. Save these recovery codes somewhere safe — they are shown once.');
      setMfa(await accountApi.mfaStatus());
    } catch (error) {
      setMfaError(error instanceof ApiError ? error.message : 'That code was not accepted.');
    } finally {
      setMfaBusy(false);
    }
  }

  async function onMfaVerify(event: FormEvent): Promise<void> {
    event.preventDefault();
    setMfaBusy(true);
    setMfaError(null);
    try {
      await accountApi.mfaVerify(mfaCode);
      setMfaCode('');
      setMfaMessage('MFA verified for this session.');
    } catch (error) {
      setMfaError(error instanceof ApiError ? error.message : 'That code was not accepted.');
    } finally {
      setMfaBusy(false);
    }
  }

  async function savePrefs(next: NotificationPreferences): Promise<void> {
    setPrefs(next);
    try {
      setPrefs(await accountApi.updateNotificationPreferences(next));
      setPrefsMessage('Notification email preferences saved.');
    } catch {
      setPrefsMessage('Could not save preferences.');
    }
  }

  return (
    <>
      <section aria-labelledby="email-change-heading" className="mt-8">
        <h2 id="email-change-heading" className="text-lg font-semibold">
          Change email
        </h2>
        {pendingEmail !== null ? (
          <div className="mt-3 text-sm">
            <p role="status">
              Waiting for confirmation from <strong>{pendingEmail}</strong>. Your current email
              still works for sign-in.
            </p>
            <button
              type="button"
              className="mt-2 rounded-lg border border-slate-300 px-3 py-1.5 font-medium hover:bg-slate-50"
              onClick={() => {
                void accountApi
                  .cancelEmailChange()
                  .then(() => {
                    setPendingEmail(null);
                    setEmailMessage('Email change cancelled.');
                  })
                  .catch(() => undefined);
              }}
            >
              Cancel email change
            </button>
          </div>
        ) : null}
        <form onSubmit={(event) => void onEmailChange(event)} className="mt-3 space-y-3">
          {emailMessage !== null ? <Alert kind="success">{emailMessage}</Alert> : null}
          {emailError !== null ? <Alert kind="error">{emailError}</Alert> : null}
          <Field label="New email">
            <input
              className={inputClassName}
              type="email"
              autoComplete="email"
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              required
            />
          </Field>
          <Field label="Password for email change">
            <input
              className={inputClassName}
              type="password"
              autoComplete="current-password"
              value={emailPassword}
              onChange={(e) => setEmailPassword(e.target.value)}
              required
            />
          </Field>
          <SubmitButton busy={emailBusy}>Send confirmation link</SubmitButton>
        </form>
      </section>

      {isStaff ? (
        <section aria-labelledby="mfa-heading" className="mt-8">
          <h2 id="mfa-heading" className="text-lg font-semibold">
            Two-factor authentication (MFA)
          </h2>
          {mfa !== null && !mfa.configured ? (
            <p className="mt-2 text-sm text-slate-600" role="status">
              MFA is not configured on this server yet (MFA_ENCRYPTION_KEY is not set).
            </p>
          ) : null}
          {mfa?.confirmed ? (
            <p className="mt-2 text-sm" role="status">
              MFA is on. Recovery codes remaining: {mfa.recoveryCodesRemaining}.
            </p>
          ) : null}
          {mfaMessage !== null ? (
            <div className="mt-3">
              <Alert kind="success">{mfaMessage}</Alert>
            </div>
          ) : null}
          {mfaError !== null ? (
            <div className="mt-3">
              <Alert kind="error">{mfaError}</Alert>
            </div>
          ) : null}
          {recoveryCodes !== null ? (
            <ul
              aria-label="Recovery codes"
              className="mt-3 grid grid-cols-2 gap-1 font-mono text-sm"
            >
              {recoveryCodes.map((code) => (
                <li key={code}>{code}</li>
              ))}
            </ul>
          ) : null}
          {mfaSecret !== null ? (
            <div className="mt-3 text-sm">
              <p>
                Secret: <code className="break-all font-mono">{mfaSecret}</code>
              </p>
              {mfaUri !== null ? (
                <p className="mt-1 break-all">
                  Setup link: <code className="font-mono text-xs">{mfaUri}</code>
                </p>
              ) : null}
            </div>
          ) : null}
          {mfa?.confirmed ? (
            <form onSubmit={(event) => void onMfaVerify(event)} className="mt-3 space-y-3">
              <Field label="Authenticator or recovery code">
                <input
                  className={inputClassName}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  required
                />
              </Field>
              <SubmitButton busy={mfaBusy}>Verify MFA for this session</SubmitButton>
            </form>
          ) : mfaSecret !== null ? (
            <form onSubmit={(event) => void onMfaConfirm(event)} className="mt-3 space-y-3">
              <Field label="Code from your authenticator app">
                <input
                  className={inputClassName}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  required
                />
              </Field>
              <SubmitButton busy={mfaBusy}>Confirm MFA</SubmitButton>
            </form>
          ) : (
            <form onSubmit={(event) => void onMfaEnroll(event)} className="mt-3 space-y-3">
              <Field label="Password for MFA setup">
                <input
                  className={inputClassName}
                  type="password"
                  autoComplete="current-password"
                  value={mfaPassword}
                  onChange={(e) => setMfaPassword(e.target.value)}
                  required
                />
              </Field>
              <SubmitButton busy={mfaBusy}>Set up MFA</SubmitButton>
            </form>
          )}
        </section>
      ) : null}

      <section aria-labelledby="notification-email-heading" className="mt-8">
        <h2 id="notification-email-heading" className="text-lg font-semibold">
          Notification emails
        </h2>
        {prefsMessage !== null ? (
          <p className="mt-2 text-sm" role="status">
            {prefsMessage}
          </p>
        ) : null}
        {prefs !== null ? (
          <div className="mt-3 space-y-2 text-sm">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={prefs.emailEnabled}
                onChange={(e) => void savePrefs({ ...prefs, emailEnabled: e.target.checked })}
              />
              Email me notifications
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={prefs.bookingEmails}
                disabled={!prefs.emailEnabled}
                onChange={(e) => void savePrefs({ ...prefs, bookingEmails: e.target.checked })}
              />
              Booking updates
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={prefs.messageEmails}
                disabled={!prefs.emailEnabled}
                onChange={(e) => void savePrefs({ ...prefs, messageEmails: e.target.checked })}
              />
              Message updates
            </label>
            <p className="text-slate-600">
              Account security emails (verification, password reset, email change) are always sent.
            </p>
          </div>
        ) : (
          <p className="mt-2 text-sm text-slate-600" role="status">
            Loading preferences…
          </p>
        )}
      </section>
    </>
  );
}
