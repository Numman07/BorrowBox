import { useEffect, useState } from 'react';

type ApiStatus = 'checking' | 'online' | 'offline';

const API_BASE_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:3000';

const CATEGORIES = [
  'Books',
  'Electronics',
  'Tools',
  'Sports & Outdoors',
  'Home & Kitchen',
  'Photography',
  'Study & Office',
  'Other',
] as const;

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

function ApiStatusBadge({ status }: { status: ApiStatus }): React.ReactElement {
  const label =
    status === 'online' ? 'API online' : status === 'offline' ? 'API offline' : 'Checking API…';
  const dotClass =
    status === 'online' ? 'bg-emerald-500' : status === 'offline' ? 'bg-red-500' : 'bg-amber-500';
  return (
    <span
      className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-700"
      role="status"
      aria-live="polite"
    >
      <span className={`h-2 w-2 rounded-full ${dotClass}`} aria-hidden="true" />
      {label}
    </span>
  );
}

export default function App(): React.ReactElement {
  const [apiStatus, setApiStatus] = useState<ApiStatus>('checking');

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 3000);
    void fetch(`${API_BASE_URL}/api/v1/health/live`, { signal: controller.signal })
      .then((res) => {
        if (!cancelled) setApiStatus(res.ok ? 'online' : 'offline');
      })
      .catch(() => {
        if (!cancelled) setApiStatus('offline');
      })
      .finally(() => window.clearTimeout(timer));
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, []);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 antialiased">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded focus:bg-white focus:px-4 focus:py-2 focus:text-cyan-800 focus:outline-2"
      >
        Skip to content
      </a>

      <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <a href="#top" className="flex items-center gap-2 text-xl font-bold tracking-tight">
            <span
              className="flex h-9 w-9 items-center justify-center rounded-lg bg-cyan-700 text-base font-bold text-white"
              aria-hidden="true"
            >
              B
            </span>
            BorrowBox
          </a>
          <nav
            aria-label="Main navigation"
            className="hidden items-center gap-6 text-sm font-medium text-slate-600 md:flex"
          >
            <a className="hover:text-cyan-800" href="#categories">
              Categories
            </a>
            <a className="hover:text-cyan-800" href="#how-it-works">
              How it works
            </a>
            <a className="hover:text-cyan-800" href="#safety">
              Safety
            </a>
          </nav>
          <ApiStatusBadge status={apiStatus} />
        </div>
      </header>

      <main id="main">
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
            <div className="mt-8 flex flex-wrap gap-3">
              <a
                href="#categories"
                className="rounded-lg bg-cyan-600 px-5 py-3 text-sm font-semibold text-white hover:bg-cyan-500 focus:outline-2 focus:outline-offset-2 focus:outline-cyan-300"
              >
                Browse categories
              </a>
              <a
                href="#how-it-works"
                className="rounded-lg border border-slate-400 px-5 py-3 text-sm font-semibold text-white hover:border-white focus:outline-2 focus:outline-offset-2 focus:outline-cyan-300"
              >
                How it works
              </a>
            </div>
            <p className="mt-6 text-sm text-slate-400">
              Phase 1 foundation — listings, booking and accounts arrive in later phases. This shell
              makes no promises it cannot keep.
            </p>
          </div>
        </section>

        <section
          id="categories"
          aria-labelledby="categories-heading"
          className="mx-auto max-w-6xl px-4 py-14 sm:px-6"
        >
          <h2 id="categories-heading" className="text-2xl font-bold">
            Categories
          </h2>
          <p className="mt-2 text-slate-600">
            The eight launch categories from the BorrowBox blueprint. Listings themselves arrive
            with Phase 4.
          </p>
          <ul className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {CATEGORIES.map((category) => (
              <li
                key={category}
                className="rounded-xl border border-slate-200 bg-white px-4 py-5 text-sm font-semibold shadow-sm"
              >
                {category}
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
          <p className="mt-4 text-sm text-slate-500">
            BorrowBox facilitates community coordination. It does not guarantee item safety,
            ownership, identity, payment or dispute outcomes.
          </p>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-8 text-sm text-slate-500 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <p>© 2026 BorrowBox — community borrowing platform.</p>
          <p>Free and open-source. No paid service is required to run it.</p>
        </div>
      </footer>
    </div>
  );
}
