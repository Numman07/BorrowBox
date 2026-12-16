import { useEffect, useState } from 'react';
import {
  ApiError,
  deletionApi,
  settingsApi,
  supportApi,
  type DeletionRequestView,
  type PlatformSettingView,
  type SupportTicketView,
} from '../lib/api';
import { formatDateTime } from '../lib/format';
import { Alert, Field, inputClassName } from './ui';

function message(error: unknown): string {
  return error instanceof ApiError ? error.message : 'Something went wrong.';
}

export function AdminSettingsSection(): React.ReactElement {
  const [settings, setSettings] = useState<PlatformSettingView[] | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [history, setHistory] = useState<
    Record<string, Array<{ version: number; value: string; reason: string; createdAt: string }>>
  >({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  useEffect(() => {
    void settingsApi
      .list()
      .then((result) => {
        setSettings(result.items);
        setValues(Object.fromEntries(result.items.map((item) => [item.key, item.value])));
      })
      .catch((err: unknown) => setError(message(err)));
  }, []);

  async function save(setting: PlatformSettingView): Promise<void> {
    setBusyKey(setting.key);
    setError(null);
    try {
      const updated = await settingsApi.update(
        setting.key,
        values[setting.key] ?? '',
        setting.version,
        reasons[setting.key]?.trim() || 'Updated from admin settings',
      );
      setSettings((current) =>
        (current ?? []).map((item) => (item.key === updated.key ? updated : item)),
      );
      setNotice(`${setting.label} saved (version ${updated.version}).`);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusyKey(null);
    }
  }

  if (settings === null) {
    return (
      <p className="text-sm text-slate-600" role="status">
        {error ?? 'Loading settings…'}
      </p>
    );
  }
  return (
    <div className="space-y-6">
      {notice !== null ? <Alert kind="success">{notice}</Alert> : null}
      {error !== null ? <Alert kind="error">{error}</Alert> : null}
      {settings.map((setting) => (
        <div key={setting.key} className="border-b border-slate-100 pb-5 last:border-b-0">
          <Field label={`${setting.label} (version ${setting.version})`}>
            <textarea
              className={inputClassName}
              rows={setting.key === 'prohibited_items_policy' ? 4 : 2}
              value={values[setting.key] ?? ''}
              onChange={(e) =>
                setValues((current) => ({ ...current, [setting.key]: e.target.value }))
              }
            />
          </Field>
          <div className="mt-2">
            <Field label={`Reason for changing ${setting.label}`}>
              <input
                className={inputClassName}
                value={reasons[setting.key] ?? ''}
                onChange={(e) =>
                  setReasons((current) => ({ ...current, [setting.key]: e.target.value }))
                }
              />
            </Field>
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busyKey === setting.key}
              onClick={() => void save(setting)}
              className="rounded-lg bg-cyan-700 px-3 py-2 text-sm font-semibold text-white hover:bg-cyan-800 disabled:opacity-50"
            >
              Save {setting.label}
            </button>
            <button
              type="button"
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium hover:bg-slate-50"
              onClick={() => {
                void settingsApi
                  .history(setting.key)
                  .then((result) =>
                    setHistory((current) => ({ ...current, [setting.key]: result.items })),
                  )
                  .catch((err: unknown) => setError(message(err)));
              }}
            >
              History
            </button>
          </div>
          {(history[setting.key] ?? []).map((entry) => (
            <p key={entry.version} className="mt-2 text-sm text-slate-600">
              v{entry.version} · {formatDateTime(entry.createdAt)} · {entry.reason} ·{' '}
              <button
                type="button"
                className="font-medium text-cyan-700 hover:underline"
                onClick={() => {
                  void settingsApi
                    .restore(setting.key, entry.version, `Restored version ${entry.version}`)
                    .then((updated) => {
                      setSettings((current) =>
                        (current ?? []).map((item) => (item.key === updated.key ? updated : item)),
                      );
                      setValues((current) => ({ ...current, [updated.key]: updated.value }));
                      setNotice(`${setting.label} restored to version ${entry.version}.`);
                    })
                    .catch((err: unknown) => setError(message(err)));
                }}
              >
                Restore v{entry.version}
              </button>
            </p>
          ))}
        </div>
      ))}
    </div>
  );
}

export function AdminSupportSection(): React.ReactElement {
  const [tickets, setTickets] = useState<SupportTicketView[] | null>(null);
  const [selected, setSelected] = useState<SupportTicketView | null>(null);
  const [reply, setReply] = useState('');
  const [staffOnly, setStaffOnly] = useState(false);
  const [status, setStatus] = useState('WAITING_MEMBER');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);

  useEffect(() => {
    void supportApi
      .listStaff(undefined, page)
      .then((result) => {
        setTickets(result.items);
        setTotal(result.total);
      })
      .catch((err: unknown) => setError(message(err)));
  }, [page]);

  async function send(): Promise<void> {
    if (selected === null) return;
    setBusy(true);
    setError(null);
    try {
      setSelected(await supportApi.replyStaff(selected.id, reply, status, staffOnly));
      setReply('');
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  if (tickets === null) {
    return (
      <p className="text-sm text-slate-600" role="status">
        {error ?? 'Loading support tickets…'}
      </p>
    );
  }
  return (
    <div>
      {error !== null ? <Alert kind="error">{error}</Alert> : null}
      <div className="mb-3 flex items-center gap-3 text-sm">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => setPage(page - 1)}
          className="font-medium text-cyan-700 disabled:text-slate-400"
        >
          Previous
        </button>
        <span>
          Page {page} · {total} ticket(s)
        </span>
        <button
          type="button"
          disabled={page * 20 >= total}
          onClick={() => setPage(page + 1)}
          className="font-medium text-cyan-700 disabled:text-slate-400"
        >
          Next
        </button>
      </div>
      {tickets.length === 0 ? (
        <p className="text-sm text-slate-600">No support tickets.</p>
      ) : (
        <ul className="space-y-2">
          {tickets.map((ticket) => (
            <li key={ticket.id}>
              <button
                type="button"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-left text-sm hover:bg-slate-50"
                onClick={() => {
                  void supportApi
                    .getStaff(ticket.id)
                    .then(setSelected)
                    .catch((err: unknown) => setError(message(err)));
                }}
              >
                <span className="font-medium">{ticket.subject}</span> — {ticket.memberName} ·{' '}
                {ticket.status.replaceAll('_', ' ').toLowerCase()}
              </button>
            </li>
          ))}
        </ul>
      )}
      {selected !== null ? (
        <div className="mt-6">
          <h3 className="font-semibold">{selected.subject}</h3>
          <ol className="mt-3 space-y-3">
            {selected.messages.map((entry) => (
              <li key={entry.id} className="rounded-lg border border-slate-200 px-3 py-2 text-sm">
                <p className="font-medium">
                  {entry.authorName}
                  {entry.staffOnly ? ' (staff-only note)' : ''}{' '}
                  <span className="font-normal text-slate-500">
                    {formatDateTime(entry.createdAt)}
                  </span>
                </p>
                <p className="mt-1 whitespace-pre-wrap">{entry.body}</p>
              </li>
            ))}
          </ol>
          <div className="mt-4 space-y-3">
            <Field label="Reply or staff note">
              <textarea
                className={inputClassName}
                rows={3}
                value={reply}
                onChange={(e) => setReply(e.target.value)}
              />
            </Field>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={staffOnly}
                onChange={(e) => setStaffOnly(e.target.checked)}
              />
              Staff-only note (member cannot see this)
            </label>
            <Field label="Ticket status after reply">
              <select
                className={inputClassName}
                value={status}
                onChange={(e) => setStatus(e.target.value)}
              >
                <option value="WAITING_MEMBER">Waiting for member</option>
                <option value="WAITING_STAFF">Waiting for staff</option>
                <option value="RESOLVED">Resolved</option>
                <option value="CLOSED">Closed</option>
                <option value="OPEN">Open</option>
              </select>
            </Field>
            <button
              type="button"
              disabled={busy}
              onClick={() => void send()}
              className="rounded-lg bg-cyan-700 px-4 py-2 text-sm font-semibold text-white hover:bg-cyan-800 disabled:opacity-50"
            >
              {busy ? 'Please wait…' : 'Send support reply'}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function AdminDeletionSection(): React.ReactElement {
  const [requests, setRequests] = useState<DeletionRequestView[] | null>(null);
  const [preview, setPreview] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [audit, setAudit] = useState<string | null>(null);

  function reload(): void {
    void deletionApi
      .list()
      .then((result) => setRequests(result.items))
      .catch((err: unknown) => setError(message(err)));
  }
  useEffect(reload, []);

  async function act(action: () => Promise<unknown>, done: string): Promise<void> {
    setError(null);
    try {
      await action();
      setNotice(done);
      reload();
    } catch (err) {
      setError(message(err));
    }
  }

  return (
    <div>
      {notice !== null ? <Alert kind="success">{notice}</Alert> : null}
      {error !== null ? (
        <div className="mt-3">
          <Alert kind="error">{error}</Alert>
        </div>
      ) : null}
      <div className="mt-3">
        <Field label="Reason for the next deletion action">
          <input
            className={inputClassName}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
      </div>
      <button
        type="button"
        className="mt-3 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium hover:bg-slate-50"
        onClick={() => {
          void deletionApi
            .verifyAudit()
            .then((result) =>
              setAudit(
                result.valid
                  ? `Audit chain valid: ${result.chained} chained, ${result.legacyUnchained} legacy entries.`
                  : 'Audit chain BROKEN — investigate before trusting the log.',
              ),
            )
            .catch((err: unknown) => setError(message(err)));
        }}
      >
        Verify audit chain
      </button>
      {audit !== null ? (
        <p className="mt-2 text-sm" role="status">
          {audit}
        </p>
      ) : null}
      {requests === null ? (
        <p className="mt-4 text-sm text-slate-600" role="status">
          Loading deletion requests…
        </p>
      ) : requests.length === 0 ? (
        <p className="mt-4 text-sm text-slate-600">No deletion requests.</p>
      ) : (
        <ul className="mt-4 space-y-4">
          {requests.map((request) => (
            <li key={request.id} className="border-b border-slate-100 pb-4 last:border-b-0">
              <p className="text-sm">
                <span className="font-semibold">{request.displayName}</span> · {request.email} ·{' '}
                {request.status}
                {request.holdReason !== null ? ` · hold: ${request.holdReason}` : ''}
              </p>
              {preview[request.id] !== undefined ? (
                <p className="mt-1 text-sm text-slate-600" role="status">
                  {preview[request.id]}
                </p>
              ) : null}
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium hover:bg-slate-50"
                  onClick={() => {
                    void deletionApi
                      .preview(request.id)
                      .then((result) =>
                        setPreview((current) => ({
                          ...current,
                          [request.id]:
                            result.blockers.length > 0
                              ? `Blocked: ${result.blockers.join(' ')}`
                              : `Dry run: no blockers. Counts: ${JSON.stringify(result.counts)}`,
                        })),
                      )
                      .catch((err: unknown) => setError(message(err)));
                  }}
                >
                  Dry-run preview
                </button>
                <button
                  type="button"
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium hover:bg-slate-50"
                  onClick={() =>
                    void act(() => deletionApi.hold(request.id, reason), 'Request held.')
                  }
                >
                  Hold
                </button>
                <button
                  type="button"
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium hover:bg-slate-50"
                  onClick={() => void act(() => deletionApi.release(request.id), 'Hold released.')}
                >
                  Release hold
                </button>
                <button
                  type="button"
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium hover:bg-slate-50"
                  onClick={() =>
                    void act(
                      () => deletionApi.cancel(request.id, reason),
                      'Request cancelled; account restored.',
                    )
                  }
                >
                  Cancel request
                </button>
                <button
                  type="button"
                  className="rounded-lg border border-red-300 px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-50"
                  onClick={() =>
                    void act(
                      () => deletionApi.complete(request.id, reason, true),
                      'Account anonymized and personal data erased.',
                    )
                  }
                >
                  Complete erasure
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
