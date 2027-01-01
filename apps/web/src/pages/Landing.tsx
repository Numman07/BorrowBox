import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { listingsApi, savedApi, type Category, type Listing } from '../lib/api';
import { useAuth } from '../lib/auth';
import ListingCard from '../components/ListingCard';
import { usePageMeta } from '../lib/usePageMeta';

const HOW_IT_WORKS = [
  {
    step: '1',
    title: 'Find it nearby',
    text: 'Browse items your neighbours are happy to lend — tools, cameras, books, camping gear and more.',
  },
  {
    step: '2',
    title: 'Request your dates',
    text: 'Pick a start and end date, agree the pickup rules with the owner, and wait for their decision.',
  },
  {
    step: '3',
    title: 'Borrow and return',
    text: 'Collect the item, use it, and return it on time in the same condition. Then leave a review.',
  },
] as const;

/** The public landing page (kept from Phase 1, updated for Phase 3 accounts and Phase 4 listings). */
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
        if (!cancelled) setRecent(res.items);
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
      <section id="top" className="bg-[#0f2440] text-white">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-24">
          <p className="text-sm font-semibold uppercase tracking-widest text-cyan-300">
            Community borrowing platform
          </p>
          <h1 className="mt-4 max-w-2xl text-4xl font-bold leading-tight sm:text-5xl">
            Borrow what you need. Lend what you own.
          </h1>
          <p className="mt-4 max-w-2xl text-lg text-slate-300">
            BorrowBox connects neighbours so useful items — tools, cameras, books, camping gear —
            get used instead of gathering dust. Clear dates, clear rules, and a record of every
            borrowing.
          </p>
          <div className="relative mt-8 max-w-xl">
            <form onSubmit={onSearch} className="flex gap-2" role="search">
              <label htmlFor="home-search" className="sr-only">
                Search listings
              </label>
              <input
                id="home-search"
                type="search"
                value={searchText}
                onChange={(event) => setSearchText(event.target.value)}
                placeholder="Start typing — “k”, “key”, “board”…"
                className="w-full rounded-lg border border-slate-400 bg-white/10 px-4 py-3 text-sm text-white placeholder:text-slate-300 focus:border-cyan-300 focus:outline-2 focus:outline-cyan-300"
              />
              <button
                type="submit"
                className="shrink-0 rounded-lg bg-cyan-700 px-5 py-3 text-sm font-semibold text-white hover:bg-cyan-500 focus:outline-2 focus:outline-offset-2 focus:outline-cyan-300"
              >
                Search
              </button>
            </form>
            {suggestions.length > 0 ? (
              <ul
                aria-label="Matching items"
                className="absolute inset-x-0 top-full z-20 mt-2 overflow-hidden rounded-xl border border-slate-200 bg-white text-left shadow-lg"
              >
                {suggestions.map((item) => (
                  <li key={item.id}>
                    <Link
                      to={`/listings/${item.slug}`}
                      className="block px-4 py-3 text-sm text-slate-800 hover:bg-cyan-50"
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
          <div className="mt-8 flex flex-wrap gap-3">
            <Link
              to="/browse"
              className="rounded-lg bg-cyan-700 px-5 py-3 text-sm font-semibold text-white hover:bg-cyan-500 focus:outline-2 focus:outline-offset-2 focus:outline-cyan-300"
            >
              Browse listings
            </Link>
            {user ? (
              <Link
                to="/listings/new"
                className="rounded-lg border border-slate-400 px-5 py-3 text-sm font-semibold text-white hover:border-white focus:outline-2 focus:outline-offset-2 focus:outline-cyan-300"
              >
                Lend an item
              </Link>
            ) : (
              <Link
                to="/register"
                className="rounded-lg border border-slate-400 px-5 py-3 text-sm font-semibold text-white hover:border-white focus:outline-2 focus:outline-offset-2 focus:outline-cyan-300"
              >
                Create an account
              </Link>
            )}
          </div>
          <p className="mt-6 text-sm text-slate-300">
            Listings are live — browse items, or register to lend your own.
          </p>
        </div>
      </section>

      {recentLoaded && recent.length === 0 ? (
        <section aria-labelledby="recent-heading" className="mx-auto max-w-6xl px-4 py-14 sm:px-6">
          <h2 id="recent-heading" className="text-2xl font-bold">
            Recently listed
          </h2>
          <p className="mt-3 text-slate-600">
            No items yet. Be the first to lend something to your neighbours.
          </p>
          <Link
            to={user ? '/listings/new' : '/register'}
            className="mt-4 inline-block rounded-lg bg-cyan-700 px-5 py-3 text-sm font-semibold text-white hover:bg-cyan-800"
          >
            {user ? 'Add your first item' : 'Join free to lend'}
          </Link>
        </section>
      ) : recent.length > 0 ? (
        <section aria-labelledby="recent-heading" className="mx-auto max-w-6xl px-4 py-14 sm:px-6">
          <div className="flex items-baseline justify-between gap-3">
            <h2 id="recent-heading" className="text-2xl font-bold">
              Recently listed
            </h2>
            <Link to="/browse" className="text-sm font-medium text-cyan-700 hover:underline">
              See all listings →
            </Link>
          </div>
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {recent.map((listing) => (
              <ListingCard
                key={listing.id}
                listing={listing}
                saved={savedIds.has(listing.id)}
                showSave={user !== null && user.id !== listing.owner.id}
              />
            ))}
          </div>
        </section>
      ) : null}

      <section
        id="categories"
        aria-labelledby="categories-heading"
        className="mx-auto max-w-6xl px-4 py-14 sm:px-6"
      >
        <h2 id="categories-heading" className="text-2xl font-bold">
          Categories
        </h2>
        <p className="mt-2 text-slate-600">Pick a category to see what neighbours are lending.</p>
        <ul className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {categories.map((category) => (
            <li key={category.id}>
              <Link
                to={`/browse?category=${encodeURIComponent(category.slug)}`}
                className="block rounded-xl border border-slate-200 bg-white px-4 py-5 text-sm font-semibold shadow-sm hover:border-cyan-700 hover:text-cyan-800"
              >
                {category.name}
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section
        id="how-it-works"
        aria-labelledby="how-heading"
        className="border-y border-slate-200 bg-white"
      >
        <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6">
          <h2 id="how-heading" className="text-2xl font-bold">
            How it works
          </h2>
          <ol className="mt-6 grid gap-6 md:grid-cols-3">
            {HOW_IT_WORKS.map((item) => (
              <li key={item.step} className="rounded-xl bg-slate-50 p-6">
                <span
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-cyan-700 text-base font-bold text-white"
                  aria-hidden="true"
                >
                  {item.step}
                </span>
                <h3 className="mt-4 text-lg font-semibold">{item.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">{item.text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section
        id="safety"
        aria-labelledby="safety-heading"
        className="mx-auto max-w-6xl px-4 py-14 sm:px-6"
      >
        <h2 id="safety-heading" className="text-2xl font-bold">
          Borrow safely
        </h2>
        <ul className="mt-4 list-disc space-y-2 pl-5 text-slate-700">
          <li>Meet in a public place when you can, and inspect the item together.</li>
          <li>Agree dates, condition and pickup details in writing before handover.</li>
          <li>Never share exact home addresses, phone numbers or ID documents publicly.</li>
          <li>Report anything unsafe — every report is reviewed by a moderator.</li>
        </ul>
        <p className="mt-4 text-sm">
          <Link to="/safety" className="font-medium text-cyan-700 hover:underline">
            Read the full Help &amp; safety page
          </Link>{' '}
          — borrowing rules, prohibited items and answers to common questions.
        </p>
        <p className="mt-4 text-sm text-slate-500">
          BorrowBox facilitates community coordination. It does not guarantee item safety,
          ownership, identity, payment or dispute outcomes.
        </p>
      </section>
    </>
  );
}
