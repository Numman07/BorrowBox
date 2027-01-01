import { useEffect, useState } from 'react';
import { ApiError, identityApi, type AdminIdentityItem } from '../lib/api';
import { Alert, inputClassName } from './ui';

/**
 * Admin ID-verification list: every submission ever made —
 * pending, approved and rejected — retained for records, with
 * the NID photos viewable here only. Admin + MFA on the API;
 * every photo view is audit-logged server-side.
 */
export default function AdminIdentitySection(): React.ReactElement {
  const [items, setItems] = useState<AdminIdentityItem[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('PENDING');
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      void identityApi
        .listForAdmin({
          status: statusFilter === 'ALL' ? undefined : statusFilter,
          search: search.trim() === '' ? undefined : search.trim(),
          page,
        })
        .then((result) => {
          if (cancelled) return;
          setItems(result.items);
          setTotal(result.total);
          setError(null);
        })
        .catch((err: unknown) => {
          if (!cancelled) {
            setError(err instanceof ApiError ? err.message : 'Could not load submissions.');
          }
        });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [statusFilter, search, page, reloadKey]);

  async function decide(item: AdminIdentityItem, decision: 'approve' | 'reject'): Promise<void> {
    setBusyId(item.id);
    setError(null);
    try {
      if (decision === 'approve') await identityApi.approve(item.id);
      else await identityApi.reject(item.id, (reasons[item.id] ?? '').trim());
      setReloadKey((key) => key + 1);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setBusyId(null);
    }
  }

  const pages = Math.max(1, Math.ceil(total / 20));

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
      <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
        <span aria-hidden="true" className="h-5 w-1 rounded-full bg-cyan-700" />
        🪪 ID verifications
      </h2>
      <p className="mt-1 text-sm text-slate-600">
        Every NID submission is kept here for records. Photos are private — only you can see them,
        and each view is logged. Approving lets the member borrow items.
      </p>
      <div className="mt-4 flex flex-col gap-3 sm:flex-row">
        <label className="text-sm font-medium text-slate-700">
          Status
          <select
            value={statusFilter}
            onChange={(event) => {
              setStatusFilter(event.target.value);
              setPage(1);
            }}
            className={`${inputClassName} mt-1`}
          >
            <option value="PENDING">Waiting for review</option>
            <option value="APPROVED">Approved</option>
            <option value="REJECTED">Rejected</option>
            <option value="ALL">All submissions</option>
          </select>
        </label>
        <label className="flex-1 text-sm font-medium text-slate-700">
          Search by name or email
          <input
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
            placeholder="e.g. Ayesha"
            className={`${inputClassName} mt-1`}
          />
        </label>
      </div>
      {error !== null ? (
        <div className="mt-4">
          <Alert kind="error">{error}</Alert>
        </div>
      ) : null}
      {items === null ? (
        <p className="mt-4 text-sm text-slate-600" role="status">
          Loading…
        </p>
      ) : items.length === 0 ? (
        <p className="mt-4 text-sm text-slate-600">No submissions here.</p>
      ) : (
        <ul className="mt-4 space-y-4">
          {items.map((item) => (
            <li key={item.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-semibold">{item.displayName}</span>
                <span className="text-slate-600">{item.email}</span>
                <span
                  className={
                    item.status === 'APPROVED'
                      ? 'rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700'
                      : item.status === 'REJECTED'
                        ? 'rounded-full border border-red-300 bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-700'
                        : 'rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-700'
                  }
                >
                  {item.status === 'PENDING'
                    ? 'Waiting for review'
                    : item.status === 'APPROVED'
                      ? 'ID verified'
                      : 'Rejected'}
                </span>
                <span className="text-slate-500">
                  Sent {new Date(item.submittedAt).toLocaleString()}
                </span>
              </div>
              {item.status === 'REJECTED' && item.rejectionReason !== null ? (
                <p className="mt-1 text-sm text-red-700">Reason: {item.rejectionReason}</p>
              ) : null}
              <button
                type="button"
                onClick={() => setOpenId(openId === item.id ? null : item.id)}
                className="mt-3 rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                {openId === item.id ? 'Hide NID photo' : 'View NID photo'}
              </button>
              {openId === item.id ? (
                <div className="mt-3 flex flex-col gap-3 sm:flex-row">
                  <img
                    src={identityApi.imageUrl(item.id, 'front')}
                    alt={`NID front of ${item.displayName}`}
                    className="max-h-80 w-full rounded-xl border border-slate-200 bg-white object-contain shadow-sm sm:w-1/2"
                  />
                  {item.hasBackPhoto ? (
                    <img
                      src={identityApi.imageUrl(item.id, 'back')}
                      alt={`NID back of ${item.displayName}`}
                      className="max-h-80 w-full rounded-xl border border-slate-200 bg-white object-contain shadow-sm sm:w-1/2"
                    />
                  ) : null}
                </div>
              ) : null}
              {item.status === 'PENDING' ? (
                <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => void decide(item, 'approve')}
                    className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
                  >
                    Approve — ID verified
                  </button>
                  <input
                    value={reasons[item.id] ?? ''}
                    onChange={(event) =>
                      setReasons((current) => ({ ...current, [item.id]: event.target.value }))
                    }
                    placeholder="Reason if rejecting (member sees this)"
                    aria-label={`Rejection reason for ${item.displayName}`}
                    className={inputClassName}
                  />
                  <button
                    type="button"
                    disabled={busyId === item.id || (reasons[item.id] ?? '').trim().length < 3}
                    onClick={() => void decide(item, 'reject')}
                    className="shrink-0 rounded-lg bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-60"
                  >
                    Reject
                  </button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4 flex items-center gap-3 text-sm">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => setPage(page - 1)}
          className="rounded-lg border border-slate-300 px-3 py-2 font-medium disabled:opacity-50"
        >
          Previous
        </button>
        <span role="status">
          Page {page} of {pages} · {total} total
        </span>
        <button
          type="button"
          disabled={page >= pages}
          onClick={() => setPage(page + 1)}
          className="rounded-lg border border-slate-300 px-3 py-2 font-medium disabled:opacity-50"
        >
          Next
        </button>
      </div>
    </section>
  );
}
