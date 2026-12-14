import { Link } from 'react-router-dom';
import { useAuth } from '../lib/auth';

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

/** The public landing page (kept from Phase 1, updated for Phase 3 accounts). */
export default function Landing(): React.ReactElement {
  const { user } = useAuth();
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
          <div className="mt-8 flex flex-wrap gap-3">
            <a
              href="#categories"
              className="rounded-lg bg-cyan-600 px-5 py-3 text-sm font-semibold text-white hover:bg-cyan-500 focus:outline-2 focus:outline-offset-2 focus:outline-cyan-300"
            >
              Browse categories
            </a>
            {user ? (
              <Link
                to="/profile"
                className="rounded-lg border border-slate-400 px-5 py-3 text-sm font-semibold text-white hover:border-white focus:outline-2 focus:outline-offset-2 focus:outline-cyan-300"
              >
                Go to your profile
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
          <p className="mt-6 text-sm text-slate-400">
            Accounts are live — register to get started. Listings and booking arrive in later
            phases.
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
          The eight launch categories from the BorrowBox blueprint. Listings themselves arrive with
          Phase 4.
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
    </>
  );
}
