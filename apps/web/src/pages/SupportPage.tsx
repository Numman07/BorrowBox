import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { ApiError, supportApi, type SupportTicketView } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatDateTime } from '../lib/format';
import { Alert, Field, SubmitButton, inputClassName } from '../components/ui';

/** General member support (Phase 12): ask for help without
 * filing a misconduct report. Private tickets, staff replies. */
export default function SupportPage(): React.ReactElement {
  const { user, loading } = useAuth();
  const [tickets, setTickets] = useState<SupportTicketView[] | null>(null);
  const [selected, setSelected] = useState<SupportTicketView | null>(null);
  const [subject, setSubject] = useState('');
  const [category, setCategory] = useState('general');
  const [body, setBody] = useState('');
  const [reply, setReply] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);

  useEffect(() => {
    if (user === null) return;
    void supportApi
      .listMine(page)
      .then((result) => {
        setTickets(result.items);
        setTotal(result.total);
      })
      .catch(() => setTickets([]));
  }, [user, page]);

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
        <p className="text-sm text-slate-600" role="status">
          Loading support…
        </p>
      </div>
    );
  }
  if (user === null) return <Navigate to="/login" replace />;

  async function onCreate(event: FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const ticket = await supportApi.create(subject, category, body);
      setTickets((current) => [ticket, ...(current ?? [])]);
      setSelected(ticket);
      setSubject('');
      setBody('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not open the ticket.');
    } finally {
      setBusy(false);
    }
  }

  async function onReply(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (selected === null) return;
    setBusy(true);
    setError(null);
    try {
      setSelected(await supportApi.replyMine(selected.id, reply));
      setReply('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not send the reply.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
      <h1 className="text-2xl font-bold">Support</h1>
      <p className="mt-2 text-sm text-slate-600">
        Ask us anything about your account or a booking. For misconduct, use the report option
        instead — see{' '}
        <Link to="/safety" className="font-medium text-cyan-700 hover:underline">
          Help &amp; safety
        </Link>
        .
      </p>
      {error !== null ? (
        <div className="mt-4">
          <Alert kind="error">{error}</Alert>
        </div>
      ) : null}

      <section aria-labelledby="new-ticket-heading" className="mt-8">
        <h2 id="new-ticket-heading" className="text-lg font-semibold">
          New support ticket
        </h2>
        <form onSubmit={(event) => void onCreate(event)} className="mt-3 space-y-3">
          <Field label="Subject">
            <input
              className={inputClassName}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              required
            />
          </Field>
          <Field label="Category">
            <select
              className={inputClassName}
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              <option value="general">General</option>
              <option value="account">Account access</option>
              <option value="booking">Booking</option>
              <option value="safety">Safety</option>
              <option value="technical">Technical</option>
            </select>
          </Field>
          <Field label="How can we help?">
            <textarea
              className={inputClassName}
              rows={4}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              required
            />
          </Field>
          <SubmitButton busy={busy}>Open ticket</SubmitButton>
        </form>
      </section>

      <section aria-labelledby="my-tickets-heading" className="mt-10">
        <h2 id="my-tickets-heading" className="text-lg font-semibold">
          Your tickets
        </h2>
        <div className="mt-2 flex items-center gap-3 text-sm">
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
        {tickets === null ? (
          <p className="mt-3 text-sm text-slate-600" role="status">
            Loading your tickets…
          </p>
        ) : tickets.length === 0 ? (
          <p className="mt-3 text-sm text-slate-600">No support tickets yet.</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {tickets.map((ticket) => (
              <li key={ticket.id}>
                <button
                  type="button"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-left text-sm hover:bg-slate-50"
                  onClick={() => {
                    void supportApi
                      .getMine(ticket.id)
                      .then(setSelected)
                      .catch(() => undefined);
                  }}
                >
                  <span className="font-medium">{ticket.subject}</span>{' '}
                  <span className="text-slate-600">
                    — {ticket.status.replaceAll('_', ' ').toLowerCase()} ·{' '}
                    {formatDateTime(ticket.updatedAt)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {selected !== null ? (
        <section aria-labelledby="ticket-detail-heading" className="mt-10">
          <h2 id="ticket-detail-heading" className="text-lg font-semibold">
            {selected.subject}
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Status: {selected.status.replaceAll('_', ' ').toLowerCase()}
          </p>
          <ol className="mt-4 space-y-3">
            {selected.messages.map((message) => (
              <li key={message.id} className="rounded-lg border border-slate-200 px-3 py-2 text-sm">
                <p className="font-medium">
                  {message.authorName}
                  {message.authorRole !== 'USER' ? ' (support)' : ''}{' '}
                  <span className="font-normal text-slate-500">
                    {formatDateTime(message.createdAt)}
                  </span>
                </p>
                <p className="mt-1 whitespace-pre-wrap">{message.body}</p>
              </li>
            ))}
          </ol>
          {selected.status !== 'CLOSED' ? (
            <form onSubmit={(event) => void onReply(event)} className="mt-4 space-y-3">
              <Field label="Reply">
                <textarea
                  className={inputClassName}
                  rows={3}
                  value={reply}
                  onChange={(e) => setReply(e.target.value)}
                  required
                />
              </Field>
              <SubmitButton busy={busy}>Send reply</SubmitButton>
            </form>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
