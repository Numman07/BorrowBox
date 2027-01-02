import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ApiError, listingsApi, savedApi, type Category, type Listing } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Alert, Field, ListingCardSkeleton, inputClassName } from '../components/ui';
import ListingCard from '../components/ListingCard';
import { usePageMeta } from '../lib/usePageMeta';

const CONDITIONS = [
  { value: '', label: 'Any condition' },
  { value: 'NEW', label: 'New' },
  { value: 'LIKE_NEW', label: 'Like new' },
  { value: 'GOOD', label: 'Good' },
  { value: 'FAIR', label: 'Fair' },
  { value: 'WORN', label: 'Worn' },
] as const;

const LENDING_MODES = [
  { value: '', label: 'Free or paid' },
  { value: 'FREE', label: 'Free to borrow' },
  { value: 'FEE', label: 'Fee per day' },
] as const;

const SORTS = [
  { value: 'newest', label: 'Newest first' },
  { value: 'updated', label: 'Recently updated' },
  { value: 'relevance', label: 'Most relevant' },
] as const;

/** Browse and search public listings (blueprint §5.3, §7). */
export default function BrowsePage(): React.ReactElement {
  usePageMeta(
    'Browse Items to Borrow — BorrowBox',
    'Browse tools, books, electronics, sports gear and household items your neighbours are lending on BorrowBox.',
  );
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [categories, setCategories] = useState<Category[]>([]);
  const [items, setItems] = useState<Listing[]>([]);
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set());
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const q = searchParams.get('q') ?? '';
  const category = searchParams.get('category') ?? '';
  const condition = searchParams.get('condition') ?? '';
  const lendingMode = searchParams.get('lendingMode') ?? '';
  const area = searchParams.get('area') ?? '';
  const availableFrom = searchParams.get('availableFrom') ?? '';
  const availableTo = searchParams.get('availableTo') ?? '';
  const sortParam = searchParams.get('sort');
  // While searching, best matches first unless the user picked a sort.
  const sort = sortParam ?? (q !== '' ? 'relevance' : 'newest');
  const page = Number(searchParams.get('page') ?? '1') || 1;

  // Live search: typing updates results after a short pause, so
  // "k", "key" and "board" all find the keyboard without pressing
  // anything. The input keeps its own state so typing never waits
  // on the network or the URL.
  const [qInput, setQInput] = useState(q);
  const lastPushedQ = useRef(q);
  useEffect(() => {
    if (q !== lastPushedQ.current) {
      // Changed from outside (clear filters, back button, link).
      lastPushedQ.current = q;
      setQInput(q);
    }
  }, [q]);
  useEffect(() => {
    if (qInput === q) return;
    const timer = setTimeout(() => {
      lastPushedQ.current = qInput;
      updateParams({ q: qInput }, true);
    }, 300);
    return () => clearTimeout(timer);
    // updateParams reads current searchParams; qInput is the trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qInput]);

  const hasFilters =
    q !== '' ||
    category !== '' ||
    condition !== '' ||
    lendingMode !== '' ||
    area !== '' ||
    availableFrom !== '' ||
    availableTo !== '' ||
    sortParam !== null ||
    page !== 1;

  useEffect(() => {
    if (user === null) return;
    let cancelled = false;
    void savedApi
      .listIds()
      .then((ids) => {
        if (!cancelled) setSavedIds(ids);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [user]);

  useEffect(() => {
    let cancelled = false;
    void listingsApi
      .listCategories()
      .then((res) => {
        if (!cancelled) setCategories(res.categories);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function load(): Promise<void> {
      setLoading(true);
      setError(null);
      try {
        const res = await listingsApi.search({
          q: q === '' ? undefined : q,
          category: category === '' ? undefined : category,
          condition: condition === '' ? undefined : condition,
          lendingMode: lendingMode === '' ? undefined : lendingMode,
          area: area === '' ? undefined : area,
          availableFrom: availableFrom === '' ? undefined : availableFrom,
          availableTo: availableTo === '' ? undefined : availableTo,
          sort,
          page,
          limit: 10,
        });
        if (cancelled) return;
        setItems(res.items);
        setTotal(res.total);
        setTotalPages(res.totalPages);
        setLoading(false);
      } catch (err: unknown) {
        if (cancelled) return;
        setError(err instanceof ApiError ? err.message : 'Could not load listings.');
        setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [q, category, condition, lendingMode, area, availableFrom, availableTo, sort, page]);

  function updateParams(next: Record<string, string>, replace = false): void {
    const params = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(next)) {
      if (value === '') params.delete(key);
      else params.set(key, value);
    }
    params.delete('page');
    setSearchParams(params, { replace });
  }

  function goToPage(nextPage: number): void {
    const params = new URLSearchParams(searchParams);
    if (nextPage <= 1) params.delete('page');
    else params.set('page', String(nextPage));
    setSearchParams(params);
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-14">
      <h1 className="text-[2.35rem] font-extrabold leading-none tracking-tight text-slate-900 sm:text-5xl">
        Browse listings
      </h1>
      <p className="mt-2 max-w-2xl text-[0.95rem] leading-relaxed text-slate-600">
        Items your neighbours are lending. Only published listings are shown here.
      </p>

      <form
        className="bb-surface mt-8 rounded-[1.9rem] border border-orange-100 p-5 ring-1 ring-orange-900/[0.04] sm:p-7"
        onSubmit={(event) => event.preventDefault()}
        aria-label="Search and filter listings"
      >
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Search">
            <input
              type="search"
              className={inputClassName}
              placeholder="Start typing — “k”, “key”, “board”…"
              value={qInput}
              onChange={(event) => setQInput(event.target.value)}
            />
          </Field>
          <Field label="Category">
            <select
              className={inputClassName}
              value={category}
              onChange={(event) => updateParams({ category: event.target.value })}
            >
              <option value="">All categories</option>
              {categories.map((c) => (
                <option key={c.id} value={c.slug}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <details className="mt-4">
          <summary className="cursor-pointer text-sm font-semibold text-cyan-800 hover:underline">
            More filters (condition, area, dates)
          </summary>
          <div className="mt-6 grid gap-5 sm:grid-cols-2 sm:gap-6 lg:grid-cols-3">
            <Field label="Condition">
              <select
                className={inputClassName}
                value={condition}
                onChange={(event) => updateParams({ condition: event.target.value })}
              >
                {CONDITIONS.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Lending mode">
              <select
                className={inputClassName}
                value={lendingMode}
                onChange={(event) => updateParams({ lendingMode: event.target.value })}
              >
                {LENDING_MODES.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Approximate area">
              <input
                type="text"
                className={inputClassName}
                placeholder="e.g. Dhanmondi, Dhaka"
                value={area}
                onChange={(event) => updateParams({ area: event.target.value })}
              />
            </Field>
            <Field label="Sort by">
              <select
                className={inputClassName}
                value={sort}
                onChange={(event) => updateParams({ sort: event.target.value })}
              >
                {SORTS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Available from">
              <input
                type="date"
                className={inputClassName}
                value={availableFrom}
                onChange={(event) => updateParams({ availableFrom: event.target.value })}
              />
            </Field>
            <Field label="Available to">
              <input
                type="date"
                className={inputClassName}
                value={availableTo}
                onChange={(event) => updateParams({ availableTo: event.target.value })}
              />
            </Field>
          </div>
        </details>
        {hasFilters ? (
          <button
            type="button"
            onClick={() => setSearchParams(new URLSearchParams())}
            className="mt-4 rounded-full border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 shadow-card transition hover:border-slate-400 hover:bg-slate-50"
          >
            Clear filters
          </button>
        ) : null}
      </form>

      <div className="mt-6" aria-live="polite">
        {loading ? (
          <div className="grid gap-5 sm:grid-cols-2 sm:gap-6 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, index) => (
              <ListingCardSkeleton key={index} />
            ))}
          </div>
        ) : error !== null ? (
          <Alert kind="error">{error}</Alert>
        ) : items.length === 0 ? (
          <div className="bb-surface rounded-[1.75rem] border border-dashed border-slate-300 p-12 text-center">
            <p className="text-lg font-semibold text-slate-900">No listings match your search</p>
            <p className="mt-2 text-sm text-slate-600">
              Try a different word, a wider area, or clear the filters to see everything.
            </p>
            {hasFilters ? (
              <button
                type="button"
                onClick={() => setSearchParams(new URLSearchParams())}
                className="mt-5 rounded-full bg-cyan-700 px-5 py-2.5 text-sm font-semibold text-white shadow-card transition hover:bg-cyan-800"
              >
                Clear filters
              </button>
            ) : null}
          </div>
        ) : (
          <>
            <p className="text-sm font-medium text-slate-500">
              {total} {total === 1 ? 'listing' : 'listings'}
            </p>
            <div className="mt-6 grid gap-5 sm:grid-cols-2 sm:gap-6 lg:grid-cols-3">
              {items.map((item) => (
                <ListingCard
                  key={item.id}
                  listing={item}
                  saved={savedIds.has(item.id)}
                  showSave={user !== null && user.id !== item.owner.id}
                />
              ))}
            </div>
            {totalPages > 1 ? (
              <nav
                className="mt-9 flex items-center justify-center gap-3"
                aria-label="Listing pages"
              >
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => goToPage(page - 1)}
                  className="bb-surface rounded-full border border-slate-300 px-5 py-2.5 text-sm font-semibold text-slate-700 transition duration-200 hover:-translate-y-0.5 hover:border-cyan-700/40 hover:text-cyan-800 active:translate-y-0 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0"
                >
                  Previous
                </button>
                <span className="text-sm text-slate-600">
                  Page {page} of {totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => goToPage(page + 1)}
                  className="bb-surface rounded-full border border-slate-300 px-5 py-2.5 text-sm font-semibold text-slate-700 transition duration-200 hover:-translate-y-0.5 hover:border-cyan-700/40 hover:text-cyan-800 active:translate-y-0 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0"
                >
                  Next
                </button>
              </nav>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
