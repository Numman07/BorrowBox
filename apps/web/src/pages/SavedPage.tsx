import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ApiError, savedApi, type Listing } from '../lib/api';
import { Alert, ListingCardSkeleton } from '../components/ui';
import ListingCard from '../components/ListingCard';

/** Saved items (blueprint §7.2): the user's private bookmarks. */
export default function SavedPage(): React.ReactElement {
  const [searchParams, setSearchParams] = useSearchParams();
  const [items, setItems] = useState<Listing[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const page = Number(searchParams.get('page') ?? '1') || 1;

  useEffect(() => {
    let cancelled = false;
    async function load(): Promise<void> {
      setLoading(true);
      setError(null);
      try {
        const result = await savedApi.list({ page });
        if (cancelled) return;
        setItems(result.items);
        setTotal(result.total);
        setTotalPages(result.totalPages);
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof ApiError ? err.message : 'Could not load your saved items.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [page]);

  function goToPage(next: number): void {
    const params = new URLSearchParams(searchParams);
    if (next <= 1) params.delete('page');
    else params.set('page', String(next));
    setSearchParams(params);
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <h1 className="text-2xl font-bold">Saved items</h1>
      <p className="mt-2 text-sm text-slate-600">
        Listings you saved for later. Only you can see this list.
      </p>

      <div className="mt-6" aria-live="polite">
        {loading ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, index) => (
              <ListingCardSkeleton key={index} />
            ))}
          </div>
        ) : error !== null ? (
          <Alert kind="error">{error}</Alert>
        ) : items.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center shadow-sm">
            <p className="text-lg font-semibold">No saved items yet</p>
            <p className="mt-2 text-sm text-slate-600">
              When you find something you would like to borrow later, use the Save button on its
              page and it will show up here.
            </p>
            <Link
              to="/browse"
              className="mt-4 inline-block rounded-lg bg-cyan-700 px-4 py-2 text-sm font-semibold text-white hover:bg-cyan-800 focus:outline-2 focus:outline-offset-2 focus:outline-cyan-700"
            >
              Browse listings
            </Link>
          </div>
        ) : (
          <>
            <p className="text-sm text-slate-600">
              {total} {total === 1 ? 'saved item' : 'saved items'}
            </p>
            <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {items.map((item) => (
                <ListingCard key={item.id} listing={item} saved showSave />
              ))}
            </div>
            {totalPages > 1 ? (
              <nav
                className="mt-6 flex items-center justify-center gap-3"
                aria-label="Saved item pages"
              >
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => goToPage(page - 1)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 focus:outline-2 focus:outline-offset-2 focus:outline-cyan-700 disabled:cursor-not-allowed disabled:opacity-50"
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
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 focus:outline-2 focus:outline-offset-2 focus:outline-cyan-700 disabled:cursor-not-allowed disabled:opacity-50"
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
