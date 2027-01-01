import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { settingsApi } from '../lib/api';
import { usePageMeta } from '../lib/usePageMeta';

/**
 * Help & safety (blueprint §7.2).
 *
 * The rules of borrowing on BorrowBox, what may never be listed,
 * how to borrow safely, and where to report a problem. This is
 * the full page; the home page keeps a short summary section
 * that links here.
 */
export default function SafetyPage(): React.ReactElement {
  usePageMeta(
    'Help and Safety — BorrowBox',
    'How to borrow and lend safely on BorrowBox: handover checks, prohibited items and reporting problems.',
  );
  const [policy, setPolicy] = useState('');
  const [supportInfo, setSupportInfo] = useState('');
  const [supportEmail, setSupportEmail] = useState('');
  useEffect(() => {
    void settingsApi
      .public()
      .then((settings) => {
        setPolicy(settings.prohibited_items_policy ?? '');
        setSupportInfo(settings.support_info ?? '');
        setSupportEmail(settings.support_email ?? '');
      })
      .catch(() => undefined);
  }, []);
  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <h1 className="text-2xl font-bold">Help &amp; safety</h1>
      <p className="mt-2 text-sm text-slate-600">
        BorrowBox is a community: you are borrowing from a real neighbour, not a shop. These rules
        keep borrowing safe and fair for everyone.
      </p>

      <section className="mt-8" aria-labelledby="rules-heading">
        <h2 id="rules-heading" className="text-xl font-semibold">
          Borrowing rules
        </h2>
        <ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-slate-700">
          <li>
            Borrow only what you need, and return it on the agreed date and in the same condition.
          </li>
          <li>
            Read the listing rules before you request. If a booking has rules, accepting them is
            part of the agreement.
          </li>
          <li>
            Check the item together at pickup and note its condition. Photos taken at handover
            protect both sides.
          </li>
          <li>
            If something breaks or goes missing, tell the owner immediately and open a dispute from
            the booking page instead of going silent.
          </li>
          <li>
            Never share your exact home address or phone number in a listing. BorrowBox shows only
            an approximate area; exchange contact details privately only when a booking is
            confirmed.
          </li>
        </ul>
      </section>

      <section className="mt-8" aria-labelledby="prohibited-heading">
        <h2 id="prohibited-heading" className="text-xl font-semibold">
          Prohibited items
        </h2>
        <p className="mt-2 text-sm text-slate-700">
          The following may never be listed on BorrowBox. Listings that break this rule are removed
          and the owner&rsquo;s account may be limited or suspended.
        </p>
        {policy !== '' ? (
          <p className="mt-2 whitespace-pre-wrap rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700">
            {policy}
          </p>
        ) : null}
        <ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-slate-700">
          <li>Weapons, ammunition, explosives or anything designed to harm.</li>
          <li>Illegal drugs, prescription medicine, alcohol or tobacco products.</li>
          <li>
            Stolen goods, counterfeit goods, or items you do not own or have no right to lend.
          </li>
          <li>Animals, perishable food, or anything unsafe, unhygienic or hazardous.</li>
          <li>
            Items that require a licence you do not hold (for example vehicles or regulated
            equipment).
          </li>
          <li>Anything offered for sale — BorrowBox is for lending, not selling.</li>
        </ul>
      </section>

      <section className="mt-8" aria-labelledby="safe-heading">
        <h2 id="safe-heading" className="text-xl font-semibold">
          Borrowing safely
        </h2>
        <ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-slate-700">
          <li>Meet in a public place in daylight for the first handover when you can.</li>
          <li>
            Keep the whole conversation inside BorrowBox messages, so there is a record if anything
            goes wrong.
          </li>
          <li>
            Never pay more than the fee per day shown on the listing. BorrowBox does not take
            payment — any fee is paid directly to the owner, and there is no escrow in the app.
          </li>
          <li>
            Check the owner&rsquo;s profile and reviews before you request. A new account with no
            history is not proof of bad intent, but meet with extra care.
          </li>
          <li>
            If a request feels wrong — pressure to pay, to meet somewhere unsafe, to move the
            conversation off the app — decline it and report it.
          </li>
        </ul>
      </section>

      <section className="mt-8" aria-labelledby="faq-heading">
        <h2 id="faq-heading" className="text-xl font-semibold">
          Frequently asked questions
        </h2>
        <dl className="mt-3 space-y-4 text-sm text-slate-700">
          <div>
            <dt className="font-semibold text-slate-900">
              What if the item is damaged when I return it?
            </dt>
            <dd className="mt-1">
              Tell the owner at once, describe the damage honestly in the return notes, and open a
              dispute from the booking page if you cannot agree. A moderator reviews it.
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-slate-900">
              What if the owner never hands the item over?
            </dt>
            <dd className="mt-1">
              Cancel the booking from its page and report the listing if the owner stops responding.
              No money changes hands on BorrowBox, so there is nothing to recover — but the report
              protects the next borrower.
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-slate-900">Can I lend something for a fee?</dt>
            <dd className="mt-1">
              Yes, you can charge a fee per day, shown clearly before anyone requests. For example,
              200 BDT per day for 3 days is 600 BDT total, paid directly to you; BorrowBox does not
              collect it.
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-slate-900">
              How do I report a listing, a message or a user?
            </dt>
            <dd className="mt-1">
              Use the report action on the listing or booking, or report a message from the
              conversation. A moderator reviews every report; you can follow its status from the
              admin queue if you are staff, or wait for a notification.
            </dd>
          </div>
        </dl>
      </section>

      <section className="mt-8" aria-labelledby="contact-heading">
        <h2 id="contact-heading" className="text-xl font-semibold">
          Report a problem
        </h2>
        <p className="mt-2 text-sm text-slate-700">
          For anything urgent, report the listing, booking, message or user directly — reports go to
          the moderation queue. For general help with your account or a booking, open a{' '}
          <Link to="/support" className="font-medium text-cyan-700 hover:underline">
            support ticket
          </Link>
          {supportEmail !== '' ? (
            <>
              {' '}
              or email{' '}
              <a
                href={`mailto:${supportEmail}`}
                className="font-medium text-cyan-700 hover:underline"
              >
                {supportEmail}
              </a>
            </>
          ) : null}
          . {supportInfo} For anything else, see the{' '}
          <Link to="/terms" className="font-medium text-cyan-700 hover:underline">
            Terms of Service
          </Link>{' '}
          and the{' '}
          <Link to="/guidelines" className="font-medium text-cyan-700 hover:underline">
            Community Guidelines
          </Link>
          .
        </p>
      </section>
    </div>
  );
}
