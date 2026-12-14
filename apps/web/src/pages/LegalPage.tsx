import { useLocation } from 'react-router-dom';

/**
 * Legal pages (blueprint §7.2).
 *
 * These are plain-language drafts for a free community lending
 * platform. They are marked as drafts because they need the
 * owner's review before they can be treated as the platform's
 * real terms — see the notice on every page. The content is
 * written to match what the app actually does (no payments, no
 * exact addresses, no tracking), not to promise anything the
 * app does not do.
 */

const DOCUMENTS: Record<
  string,
  { title: string; sections: { heading: string; body: string[] }[] }
> = {
  terms: {
    title: 'Terms of Service',
    sections: [
      {
        heading: 'What BorrowBox is',
        body: [
          'BorrowBox is a free community platform where people list items they own and lend them to neighbours. BorrowBox itself does not own, inspect, insure or deliver any item, and it does not collect payments, deposits or fees on anyone’s behalf.',
          'A listing is an offer by its owner. A booking is an agreement between the owner and the borrower. BorrowBox provides the meeting place, the booking record and the moderation queue — the lending itself happens between the two people.',
        ],
      },
      {
        heading: 'Who can use BorrowBox',
        body: [
          'You must be able to enter into a simple lending agreement in your own jurisdiction, and you must register with a real email address you control. One person, one account. You are responsible for everything done with your account.',
          'Moderators and admins may limit or suspend accounts that break these terms, the Community Guidelines, or the law.',
        ],
      },
      {
        heading: 'Listing and borrowing',
        body: [
          'List only items you own or have the right to lend. Describe them honestly — condition, accessories, rules and any optional fee must be as stated. Prohibited items are listed on the Help & safety page and are removed on sight.',
          'Borrowers must return items on the agreed date and in the same condition, apart from fair wear. If something is damaged or lost, tell the owner immediately and use the dispute process on the booking page.',
          'Either side may cancel a booking before pickup under the rules shown on the booking page. A booking that is not picked up expires on its own.',
        ],
      },
      {
        heading: 'Disputes',
        body: [
          'If the two sides cannot agree, either side may open a dispute from the booking page. A moderator reviews the booking history and the evidence and resolves it: the item is returned, the booking is completed, or the booking is cancelled. Moderators do not order payments — BorrowBox has no payment system and cannot enforce compensation.',
        ],
      },
      {
        heading: 'Liability',
        body: [
          'BorrowBox is provided free, as-is, without warranties. BorrowBox is not liable for the condition of any item, for loss or damage to an item, or for anything that happens between an owner and a borrower. Nothing here limits liability that cannot be limited by law.',
          'These terms may change; the current version is the one published on this page.',
        ],
      },
    ],
  },
  privacy: {
    title: 'Privacy Policy',
    sections: [
      {
        heading: 'What we collect',
        body: [
          'Your email address, display name, password (stored only as a one-way hash — nobody at BorrowBox can read it), and whatever you put in your profile (bio, approximate area, contact preference).',
          'Your listings, bookings, messages, reviews, reports and the photos you upload. Listing photos and evidence photos are stored on the server that runs BorrowBox.',
          'Technical records the app needs to work: session cookies, login attempts and error logs.',
        ],
      },
      {
        heading: 'What we never share',
        body: [
          'Your exact home address and phone number are never shown on a listing or a public profile — only the approximate area you choose. Your email address is never shown to other members. Messages are visible only to the booking’s two participants and to moderators handling a report or dispute.',
          'BorrowBox does not sell data, does not show third-party advertising, and does not use tracking cookies.',
        ],
      },
      {
        heading: 'How long we keep it',
        body: [
          'Booking, review and audit history is kept so that disputes and moderation can be reviewed later. If you delete your account, your personal details are removed; bookings and reviews you took part in are kept without your name, so the other side’s history stays intact.',
        ],
      },
      {
        heading: 'Your choices',
        body: [
          'You can edit your profile, change your password, and delete your account from your profile page. You can ask for a copy of your data by contacting the platform owner.',
        ],
      },
    ],
  },
  guidelines: {
    title: 'Community Guidelines',
    sections: [
      {
        heading: 'Be a good neighbour',
        body: [
          'Treat the other side the way you would want to be treated. Answer requests promptly, even to decline. Show up when you agreed to, or say so in good time if you cannot.',
        ],
      },
      {
        heading: 'Be honest',
        body: [
          'Describe items truthfully, photograph their real condition, and disclose faults. Do not list items you do not own, and do not copy another member’s listing.',
        ],
      },
      {
        heading: 'Keep it in the app',
        body: [
          'Keep the conversation in BorrowBox messages until a booking is confirmed. That record protects both sides if anything is disputed later.',
        ],
      },
      {
        heading: 'No harassment, no hate',
        body: [
          'No harassment, threats, discrimination or hate speech — in listings, messages, reviews or reports. Accounts that harass other members are suspended.',
        ],
      },
      {
        heading: 'If you see a problem',
        body: [
          'Report it instead of taking it into your own hands. Reports go to the moderation queue and every report is reviewed.',
        ],
      },
    ],
  },
  cookies: {
    title: 'Cookie & Storage Notice',
    sections: [
      {
        heading: 'What is stored in your browser',
        body: [
          'A session cookie that keeps you logged in, and a CSRF cookie that protects your forms from cross-site forgery. Both are first-party, both expire when your session ends, and neither is used for tracking.',
          'The app does not set advertising or analytics cookies. There is no third-party tracking on BorrowBox.',
        ],
      },
      {
        heading: 'What is stored on the server',
        body: [
          'Your account, listings, bookings, messages and the photos you upload — see the Privacy Policy for the full list and how long each is kept.',
        ],
      },
      {
        heading: 'Your choices',
        body: [
          'Logging out clears your session. Deleting your browser cookies signs you out. You cannot use BorrowBox without the session cookie — it is what keeps you logged in.',
        ],
      },
    ],
  },
};

export default function LegalPage(): React.ReactElement {
  const { pathname } = useLocation();
  // Routes are /terms, /privacy, /guidelines, /cookies.
  const slug = pathname.replace(/^\//, '');
  const document = DOCUMENTS[slug] ?? null;

  if (document === null) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
        <h1 className="text-2xl font-bold">Page not found</h1>
        <p className="mt-2 text-sm text-slate-600">
          That legal page does not exist. Try the Terms of Service, Privacy Policy, Community
          Guidelines or the Cookie &amp; Storage Notice from the footer.
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
      <div
        className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800"
        role="note"
      >
        <strong>Draft — needs owner review.</strong> This page is a plain-language draft written for
        this project. It is not legal advice and has not been reviewed by a lawyer. The owner should
        review it before treating it as the platform&rsquo;s real terms.
      </div>
      <h1 className="mt-6 text-2xl font-bold">{document.title}</h1>
      {document.sections.map((section) => (
        <section key={section.heading} className="mt-6">
          <h2 className="text-xl font-semibold">{section.heading}</h2>
          {section.body.map((paragraph) => (
            <p key={paragraph.slice(0, 32)} className="mt-2 text-sm leading-relaxed text-slate-700">
              {paragraph}
            </p>
          ))}
        </section>
      ))}
    </div>
  );
}
