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
    chip: 'bg-orange-100 text-orange-700',
    path: 'M4 19.5A2.5 2.5 0 0 1 6.5 17H20V4H6.5A2.5 2.5 0 0 0 4 6.5v13zM4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5',
  },
  electronics: {
    chip: 'bg-orange-100 text-orange-700',
    path: 'M13 2 4.5 13.5H11L9.5 22 19 10h-6.5L13 2z',
  },
  'home-kitchen': {
    chip: 'bg-orange-100 text-orange-700',
    path: 'M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z',
  },
  photography: {
    chip: 'bg-orange-100 text-orange-700',
    path: 'M4 8h3l2-3h6l2 3h3v11H4zM12 16a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z',
  },
  'sports-outdoors': {
    chip: 'bg-orange-100 text-orange-700',
    path: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3.5 9h17M3.5 15h17M12 3c2.5 2.6 3.8 5.7 3.8 9S14.5 18.4 12 21c-2.5-2.6-3.8-5.7-3.8-9S9.5 5.6 12 3z',
  },
  'study-office': {
    chip: 'bg-orange-100 text-orange-700',
    path: 'M5 21V5a2 2 0 0 1 2-2h12v16H7a2 2 0 0 0-2 2zm0 0a2 2 0 0 0 2 2h12',
  },
  tools: {
    chip: 'bg-orange-100 text-orange-700',
    path: 'M14.7 6.3a4.5 4.5 0 0 0-6 6L3 18l3 3 5.7-5.7a4.5 4.5 0 0 0 6-6L14 13l-3-3 3.7-3.7z',
  },
  other: {
    chip: 'bg-orange-100 text-orange-700',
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
      <section
        id="top"
        className="bb-hero-gloss relative overflow-hidden rounded-b-[2rem] bg-[#fff9f2] shadow-lift sm:rounded-b-[3rem]"
      >
        <div className="relative z-10 mx-auto grid max-w-6xl items-center gap-10 px-4 pb-16 pt-14 sm:px-6 sm:pb-24 sm:pt-20 lg:grid-cols-[1.05fr_0.95fr] lg:gap-16">
          <div>
            <p className="inline-flex items-center gap-2 rounded-full bg-orange-50 px-3.5 py-1.5 text-[0.7rem] font-bold uppercase tracking-[0.18em] text-orange-800 ring-1 ring-orange-200 bb-tile-gloss">
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-orange-500" />
              Community borrowing platform
            </p>
            <h1 className="mt-6 max-w-2xl text-[2.95rem] font-extrabold leading-[1.0] tracking-tight text-stone-900 sm:text-[4.85rem]">
              Borrow what you need.
              <br />
              <span className="bb-headline-accent">Lend what you own.</span>
            </h1>
            <p className="mt-5 max-w-xl text-[1.05rem] leading-relaxed text-slate-600">
              BorrowBox connects neighbours so useful items — tools, cameras, books, camping gear —
              get used instead of gathering dust. Clear dates, clear rules, and a record of every
              borrowing.
            </p>

            <div className="relative mt-8 max-w-xl">
              <form
                onSubmit={onSearch}
                className="bb-search-gloss flex gap-1.5 rounded-full p-2 ring-1 ring-orange-300/90 transition focus-within:ring-4 focus-within:ring-orange-500/25"
                role="search"
              >
                <label htmlFor="home-search" className="sr-only">
                  Search listings
                </label>
                <input
                  id="home-search"
                  type="search"
                  value={searchText}
                  onChange={(event) => setSearchText(event.target.value)}
                  placeholder='Try "camera" or "drill"'
                  className="w-full rounded-full bg-transparent px-4 py-2.5 text-base text-slate-900 placeholder:text-slate-400 focus:outline-none sm:text-[0.95rem]"
                />
                <button
                  type="submit"
                  className="shrink-0 bb-btn-gloss rounded-full bg-cyan-700 px-6 py-3 text-sm font-semibold text-white transition duration-200 hover:bg-cyan-800 active:scale-[0.98] focus:outline-none focus:ring-4 focus:ring-cyan-700/25"
                >
                  Search
                </button>
              </form>
              {suggestions.length > 0 ? (
                <ul
                  aria-label="Matching items"
                  className="absolute inset-x-0 top-full z-20 mt-2 overflow-hidden rounded-2xl border border-slate-200/90 bg-white p-1.5 shadow-lift"
                >
                  {suggestions.map((item) => (
                    <li key={item.id}>
                      <Link
                        to={`/listings/${item.slug}`}
                        className="block rounded-xl px-3.5 py-3 text-sm text-slate-800 transition hover:bg-cyan-50"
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

            <div className="mt-6 flex flex-wrap gap-3">
              <Link
                to="/browse"
                className="bb-btn-gloss rounded-full bg-cyan-700 px-6 py-3 text-sm font-semibold text-white transition duration-200 hover:-translate-y-0.5 hover:bg-cyan-800 active:translate-y-0 focus:outline-none focus:ring-4 focus:ring-orange-500/30"
              >
                Browse listings
              </Link>
              <Link
                to={user ? '/listings/new' : '/register'}
                className="rounded-full border border-orange-300 bg-white/80 px-6 py-3 text-sm font-semibold text-orange-800 shadow-card transition duration-200 hover:-translate-y-0.5 hover:border-orange-500 hover:bg-orange-50 active:translate-y-0 focus:outline-none focus:ring-4 focus:ring-orange-500/25"
              >
                {user ? 'Lend an item' : 'Create an account'}
              </Link>
            </div>
            <p className="mt-5 flex items-center gap-2 text-sm text-slate-600 before:h-1.5 before:w-1.5 before:rounded-full before:bg-emerald-400 before:content-['']">
              Listings are live — browse items, or register to lend your own.
            </p>
          </div>

          {categories.length > 0 ? (
            <nav
              id="categories"
              aria-label="Categories"
              className="bb-glass-panel scroll-mt-24 rounded-[2.1rem] p-5 ring-1 ring-white/80 sm:p-6"
            >
              <p className="text-lg font-semibold tracking-tight text-stone-900">
                What do you need today?
              </p>
              <div className="mt-4 grid grid-cols-2 gap-3">
                {categories.map((category) => {
                  const style = categoryStyle(category.slug);
                  return (
                    <Link
                      key={category.id}
                      to={`/browse?category=${encodeURIComponent(category.slug)}`}
                      className="group/tile flex min-w-0 items-center gap-2 bb-tile-gloss rounded-[1.2rem] bg-white/90 px-3 py-3 backdrop-blur text-[13px] font-semibold text-stone-800 shadow-card ring-1 ring-orange-100 transition duration-200 hover:-translate-y-0.5 hover:bg-orange-50/95 hover:ring-orange-400/70 active:translate-y-0 focus:outline-2 focus:outline-orange-500 sm:gap-3 sm:px-4 sm:py-4 sm:text-sm"
                    >
                      <span
                        aria-hidden="true"
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl shadow-[inset_0_1px_0_#fff,0_10px_20px_-10px_rgb(234_88_12/0.65)] ring-1 ring-orange-300/80 transition duration-200 group-hover/tile:scale-105 sm:h-11 sm:w-11 ${style.chip}`}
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
                      <span className="min-w-0 leading-snug [overflow-wrap:anywhere]">
                        {category.name}
                      </span>
                      <span
                        aria-hidden="true"
                        className="ml-auto hidden shrink-0 text-orange-500 sm:inline"
                      >
                        →
                      </span>
                    </Link>
                  );
                })}
              </div>
            </nav>
          ) : null}
        </div>
      </section>

      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <section aria-labelledby="recent-heading" className="py-14 sm:py-20">
          <div className="flex items-baseline justify-between gap-3">
            <h2
              id="recent-heading"
              className="text-[2rem] font-extrabold tracking-tight text-slate-900 sm:text-4xl"
            >
              Recently listed
            </h2>
            <Link
              to="/browse"
              className="shrink-0 rounded-full border border-slate-300 bg-white px-3.5 py-1.5 text-sm font-semibold text-cyan-800 shadow-card transition hover:border-cyan-700 hover:bg-cyan-50"
            >
              See all{totalListings !== null ? ` (${totalListings})` : ''} →
            </Link>
          </div>

          {recent.length > 0 ? (
            <div className="mt-7 grid gap-5 sm:grid-cols-2 sm:gap-6 lg:grid-cols-3">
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
            <div className="bb-surface mt-7 rounded-[1.75rem] border border-dashed border-slate-300 p-10 text-center">
              <p className="text-slate-600">
                No items listed yet. Be the first to lend something to your neighbours.
              </p>
              <Link
                to={user ? '/listings/new' : '/register'}
                className="mt-4 inline-block rounded-full bg-cyan-700 px-5 py-2.5 text-sm font-semibold text-white shadow-card transition hover:bg-cyan-800"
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
        className="bb-surface scroll-mt-20 border-t border-slate-200/80"
      >
        <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
          <h2
            id="how-heading"
            className="text-[2rem] font-extrabold tracking-tight text-slate-900 sm:text-4xl"
          >
            How it works
          </h2>
          <ol className="mt-8 grid gap-5 sm:grid-cols-3 sm:gap-6">
            {HOW_IT_WORKS.map((item) => (
              <li
                key={item.title}
                className="bb-surface rounded-[1.75rem] border border-slate-200/80 p-6 transition duration-200 hover:-translate-y-0.5 hover:shadow-lift sm:p-7"
              >
                <h3 className="text-lg font-bold tracking-tight text-slate-900">{item.title}</h3>
                <p className="mt-2 text-[0.95rem] leading-relaxed text-slate-600">{item.text}</p>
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
