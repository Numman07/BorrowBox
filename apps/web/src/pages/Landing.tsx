import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { listingsApi, savedApi, type Category, type Listing } from '../lib/api';
import { useAuth } from '../lib/auth';
import ListingCard from '../components/ListingCard';
import { usePageMeta } from '../lib/usePageMeta';

const HOW_IT_WORKS = [
  {
    title: '1. Find an item',
    text: 'Search or browse items people near you are lending.',
  },
  {
    title: '2. Request your dates',
    text: 'Pick a start and end date and wait for the owner to accept.',
  },
  {
    title: '3. Borrow and return',
    text: 'Collect the item, use it, and return it on time.',
  },
] as const;

const CATEGORY_STYLE: Record<string, { chip: string; path: string }> = {
  books: {
    chip: 'bg-amber-400/15 text-amber-300',
    path: 'M4 19.5A2.5 2.5 0 0 1 6.5 17H20V4H6.5A2.5 2.5 0 0 0 4 6.5v13zM4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5',
  },
  electronics: {
    chip: 'bg-sky-400/15 text-sky-300',
    path: 'M13 2 4.5 13.5H11L9.5 22 19 10h-6.5L13 2z',
  },
  'home-kitchen': {
    chip: 'bg-rose-400/15 text-rose-300',
    path: 'M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z',
  },
  photography: {
    chip: 'bg-violet-400/15 text-violet-300',
    path: 'M4 8h3l2-3h6l2 3h3v11H4zM12 16a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z',
  },
  'sports-outdoors': {
    chip: 'bg-emerald-400/15 text-emerald-300',
    path: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3.5 9h17M3.5 15h17M12 3c2.5 2.6 3.8 5.7 3.8 9S14.5 18.4 12 21c-2.5-2.6-3.8-5.7-3.8-9S9.5 5.6 12 3z',
  },
  'study-office': {
    chip: 'bg-teal-400/15 text-teal-300',
    path: 'M5 21V5a2 2 0 0 1 2-2h12v16H7a2 2 0 0 0-2 2zm0 0a2 2 0 0 0 2 2h12',
  },
  tools: {
    chip: 'bg-orange-400/15 text-orange-300',
    path: 'M14.7 6.3a4.5 4.5 0 0 0-6 6L3 18l3 3 5.7-5.7a4.5 4.5 0 0 0 6-6L14 13l-3-3 3.7-3.7z',
  },
  other: {
    chip: 'bg-slate-400/15 text-slate-300',
    path: 'M21 8 12 3 3 8v8l9 5 9-5zM3 8l9 5 9-5M12 13v8',
  },
};

function categoryStyle(slug: string): { chip: string; path: string } {
  return CATEGORY_STYLE[slug] ?? CATEGORY_STYLE.other;
}

/** The public landing page. */
export default function Landing(): React.ReactElement {
  usePageMeta(
    'BorrowBox — Borrow Items From Your Community',
    'Borrow tools, books, electronics and household items from neighbours for free on BorrowBox, and lend what you own.',
  );
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchText, setSearchText] = useState('');
  const [categories, setCategories] = useState<Category[]>([]);
  const [recent, setRecent] = useState<Listing[]>([]);
  const [totalListings, setTotalListings] = useState<number | null>(null);
  const [recentLoaded, setRecentLoaded] = useState(false);
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set());
  const [suggestionState, setSuggestionState] = useState<{ q: string; items: Listing[] }>({
    q: '',
    items: [],
  });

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
    void listingsApi
      .search({ limit: 6 })
      .then((res) => {
        if (!cancelled) {
          setRecent(res.items);
          setTotalListings(res.total);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setRecentLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Live suggestions while typing: "k", "key" or "board" already
  // surface the keyboard; no need to finish the word or submit.
  useEffect(() => {
    const text = searchText.trim();
    if (text === '') return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void listingsApi
        .search({ q: text, limit: 6, sort: 'relevance' })
        .then((res) => {
          if (!cancelled) setSuggestionState({ q: text, items: res.items });
        })
        .catch(() => {
          if (!cancelled) setSuggestionState({ q: text, items: [] });
        });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchText]);

  const suggestions =
    suggestionState.q === searchText.trim() && searchText.trim() !== ''
      ? suggestionState.items
      : [];

  function onSearch(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const query = searchText.trim() === '' ? '' : `?q=${encodeURIComponent(searchText.trim())}`;
    void navigate(`/browse${query}`);
  }

  return (
    <>
      <section id="top" className="bg-[#0b2745]">
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-12 sm:px-6 sm:py-16 lg:grid-cols-[1.05fr_0.95fr] lg:gap-14">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-cyan-300">
              Community borrowing platform
            </p>
            <h1 className="mt-4 max-w-2xl text-4xl font-bold leading-tight text-white sm:text-5xl">
              Borrow what you need.
              <br />
              Lend what you own.
            </h1>
            <p className="mt-4 max-w-2xl leading-relaxed text-slate-300">
              BorrowBox connects neighbours so useful items — tools, cameras, books, camping gear —
              get used instead of gathering dust. Clear dates, clear rules, and a record of every
              borrowing.
            </p>

            <div className="relative mt-7 max-w-xl">
              <form onSubmit={onSearch} className="flex gap-2" role="search">
                <label htmlFor="home-search" className="sr-only">
                  Search listings
                </label>
                <input
                  id="home-search"
                  type="search"
                  value={searchText}
                  onChange={(event) => setSearchText(event.target.value)}
                  placeholder='Try "camera" or "drill"'
                  className="w-full rounded-lg border border-slate-500 bg-white/10 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-300 focus:border-cyan-300 focus:outline-2 focus:outline-cyan-300"
                />
                <button
                  type="submit"
                  className="shrink-0 rounded-lg bg-cyan-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-cyan-600 focus:outline-2 focus:outline-offset-2 focus:outline-cyan-300"
                >
                  Search
                </button>
              </form>
              {suggestions.length > 0 ? (
                <ul
                  aria-label="Matching items"
                  className="absolute inset-x-0 top-full z-20 mt-2 overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg"
                >
                  {suggestions.map((item) => (
                    <li key={item.id}>
                      <Link
                        to={`/listings/${item.slug}`}
                        className="block px-4 py-3 text-sm text-slate-800 hover:bg-slate-50"
                      >
                        <span className="font-semibold">{item.title}</span>
                        <span className="text-slate-500">
                          {' '}
                          · {item.category.name} · {item.pickupArea}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>

            <div className="mt-7 flex flex-wrap gap-3">
              <Link
                to="/browse"
                className="rounded-lg bg-cyan-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-cyan-600 focus:outline-2 focus:outline-offset-2 focus:outline-cyan-300"
              >
                Browse listings
              </Link>
              <Link
                to={user ? '/listings/new' : '/register'}
                className="rounded-lg border border-slate-400 px-5 py-2.5 text-sm font-semibold text-white hover:border-white focus:outline-2 focus:outline-offset-2 focus:outline-cyan-300"
              >
                {user ? 'Lend an item' : 'Create an account'}
              </Link>
            </div>
            <p className="mt-5 text-sm text-slate-300">
              Listings are live — browse items, or register to lend your own.
            </p>
          </div>

          {categories.length > 0 ? (
            <nav id="categories" aria-label="Categories" className="scroll-mt-24">
              <p className="text-sm font-semibold text-white">What do you need today?</p>
              <div className="mt-3 grid grid-cols-2 gap-2.5">
                {categories.map((category) => {
                  const style = categoryStyle(category.slug);
                  return (
                    <Link
                      key={category.id}
                      to={`/browse?category=${encodeURIComponent(category.slug)}`}
                      className="flex items-center gap-3 rounded-xl bg-white/[0.06] px-3.5 py-3 text-sm font-medium text-slate-100 ring-1 ring-white/10 transition hover:bg-white/10 focus:outline-2 focus:outline-cyan-300"
                    >
                      <span
                        aria-hidden="true"
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${style.chip}`}
                      >
                        <svg
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          className="h-5 w-5"
                        >
                          <path d={style.path} />
                        </svg>
                      </span>
                      <span className="leading-snug">{category.name}</span>
                    </Link>
                  );
                })}
              </div>
            </nav>
          ) : null}
        </div>
      </section>

      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <section aria-labelledby="recent-heading" className="py-10">
          <div className="flex items-baseline justify-between gap-3">
            <h2 id="recent-heading" className="text-xl font-bold text-slate-900">
              Recently listed
            </h2>
            <Link
              to="/browse"
              className="shrink-0 text-sm font-medium text-cyan-700 hover:underline"
            >
              See all{totalListings !== null ? ` (${totalListings})` : ''} →
            </Link>
          </div>

          {recent.length > 0 ? (
            <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {recent.map((listing) => (
                <ListingCard
                  key={listing.id}
                  listing={listing}
                  saved={savedIds.has(listing.id)}
                  showSave={user !== null && user.id !== listing.owner.id}
                />
              ))}
            </div>
          ) : recentLoaded ? (
            <div className="mt-5 rounded-xl border border-slate-200 bg-white p-6">
              <p className="text-slate-600">
                No items listed yet. Be the first to lend something to your neighbours.
              </p>
              <Link
                to={user ? '/listings/new' : '/register'}
                className="mt-4 inline-block rounded-lg bg-cyan-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-cyan-800"
              >
                {user ? 'Add your first item' : 'Join free to lend'}
              </Link>
            </div>
          ) : (
            <p className="mt-5 text-sm text-slate-500">Loading items…</p>
          )}
        </section>
      </div>

      <section
        id="how-it-works"
        aria-labelledby="how-heading"
        className="scroll-mt-20 border-t border-slate-200 bg-white"
      >
        <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
          <h2 id="how-heading" className="text-xl font-bold text-slate-900">
            How it works
          </h2>
          <ol className="mt-5 grid gap-6 sm:grid-cols-3">
            {HOW_IT_WORKS.map((item) => (
              <li key={item.title} className="rounded-xl border border-slate-200 bg-slate-50 p-5">
                <h3 className="font-semibold text-slate-900">{item.title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-slate-600">{item.text}</p>
              </li>
            ))}
          </ol>
          <p className="mt-8 max-w-3xl text-sm leading-relaxed text-slate-600">
            Borrowing needs a verified email and NID identity check. Meet in a public place when you
            can, and agree the dates and condition in writing before handover.{' '}
            <Link to="/safety" className="font-medium text-cyan-700 hover:underline">
              Read Help &amp; safety
            </Link>
            .
          </p>
          <p className="mt-3 max-w-3xl text-xs leading-relaxed text-slate-500">
            BorrowBox helps neighbours coordinate. It does not guarantee item safety, ownership,
            identity, payment or dispute outcomes.
          </p>
        </div>
      </section>
    </>
  );
}
