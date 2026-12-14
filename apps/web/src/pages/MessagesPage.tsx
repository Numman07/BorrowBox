import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ApiError, bookingsApi, messagesApi, type Booking, type Message } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Alert, SubmitButton, inputClassName } from '../components/ui';
import ReportForm from '../components/ReportForm';

function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));
}

/** Booking conversation (blueprint §5.6): one thread between the
 * owner and the borrower. Messages are rendered as plain text —
 * never as HTML. The thread polls every 30 seconds while the
 * page is open; messages the other participant sent are marked
 * read explicitly while this view is open. */
export default function MessagesPage(): React.ReactElement {
  const { id } = useParams();
  const { user } = useAuth();
  const [booking, setBooking] = useState<Booking | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'not-found' | 'error'>('loading');
  const [body, setBody] = useState('');
  const [sendError, setSendError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (user === null || id === undefined) return undefined;
    let cancelled = false;
    async function load(): Promise<void> {
      if (document.hidden) return;
      try {
        const [detail, thread] = await Promise.all([
          bookingsApi.get(id ?? ''),
          messagesApi.get(id ?? ''),
        ]);
        if (cancelled) return;
        setBooking(detail);
        setMessages(thread.messages);
        setStatus('ready');
      } catch (err: unknown) {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 404) {
          setStatus('not-found');
        } else {
          setStatus('error');
        }
      }
    }
    void load();
    const timer = setInterval(() => void load(), 30_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [user, id]);

  // Explicit read receipt: while this view is open, mark the
  // other participant's unread messages read. Reading the list
  // alone never does this — this effect is the explicit action.
  useEffect(() => {
    if (user === null || id === undefined) return undefined;
    if (!messages.some((m) => m.senderId !== user.id && m.readAt === null)) return undefined;
    let cancelled = false;
    void messagesApi.markRead(id).then(() => {
      if (cancelled) return;
      setMessages((prev) =>
        prev.map((m) =>
          m.senderId !== user.id && m.readAt === null
            ? { ...m, readAt: new Date().toISOString() }
            : m,
        ),
      );
    });
    return () => {
      cancelled = true;
    };
  }, [messages, user, id]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  async function onSend(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (id === undefined || body.trim() === '') return;
    setSendError(null);
    setBusy(true);
    try {
      const sent = await messagesApi.send(id, body.trim());
      setMessages((prev) => [...prev, sent]);
      setBody('');
    } catch (err: unknown) {
      if (err instanceof ApiError) setSendError(err.message);
      else setSendError('Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  if (user === null) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
        <Alert kind="info">
          Please{' '}
          <Link className="font-medium underline" to="/login">
            log in
          </Link>{' '}
          to read your messages.
        </Alert>
      </div>
    );
  }
  if (status === 'loading') {
    return (
      <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
        <p className="text-slate-600">Loading messages…</p>
      </div>
    );
  }
  if (status === 'not-found' || booking === null) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
        <Alert kind="error">This booking was not found.</Alert>
        <p className="mt-4">
          <Link className="font-medium text-cyan-700 hover:underline" to="/bookings">
            ← My bookings
          </Link>
        </p>
      </div>
    );
  }
  if (status === 'error') {
    return (
      <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
        <Alert kind="error">Messages could not be loaded. Please try again.</Alert>
      </div>
    );
  }

  const otherName =
    booking.owner.id === user.id ? booking.borrower.displayName : booking.owner.displayName;

  return (
    <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
      <p>
        <Link className="font-medium text-cyan-700 hover:underline" to={`/bookings/${booking.id}`}>
          ← {booking.listing.title}
        </Link>
      </p>
      <h1 className="mt-4 text-2xl font-bold">Messages with {otherName}</h1>
      <p className="mt-1 text-sm text-slate-600">
        Only you and {otherName} can read this conversation.
      </p>

      <div className="mt-6 space-y-4" aria-live="polite">
        {messages.length === 0 ? (
          <p className="rounded-lg border border-slate-200 bg-white p-4 text-slate-600">
            No messages yet. Say hello to arrange the handover.
          </p>
        ) : (
          messages.map((message) => {
            const mine = message.senderId === user.id;
            return (
              <div key={message.id}>
                <div className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                  <div
                    className={`max-w-[80%] rounded-lg px-4 py-3 ${
                      mine ? 'bg-cyan-700 text-white' : 'border border-slate-200 bg-white'
                    }`}
                  >
                    <p className="text-xs font-medium opacity-80">
                      {mine ? 'You' : message.senderDisplayName} ·{' '}
                      {formatDateTime(message.createdAt)}
                    </p>
                    {/* Rendered as React text on purpose: a message
                        body is never interpreted as HTML. */}
                    <p className="mt-1 whitespace-pre-wrap break-words">{message.body}</p>
                  </div>
                </div>
                {!mine ? (
                  <div className="mt-1 flex justify-start">
                    <ReportForm targetType="MESSAGE" targetId={message.id} targetLabel="message" />
                  </div>
                ) : null}
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      <form onSubmit={(event) => void onSend(event)} className="mt-6 space-y-3" noValidate>
        {sendError !== null ? <Alert kind="error">{sendError}</Alert> : null}
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-700">Your message</span>
          <textarea
            className={inputClassName}
            rows={3}
            value={body}
            maxLength={2000}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Write a message…"
            disabled={busy}
            required
          />
        </label>
        <div className="flex items-center justify-between gap-4">
          <span className="text-xs text-slate-500">{body.length}/2000</span>
          <SubmitButton busy={busy}>Send</SubmitButton>
        </div>
      </form>
    </div>
  );
}
