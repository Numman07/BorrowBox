import { Link } from 'react-router-dom';
import { listingImageSrc, type Listing } from '../lib/api';
import SaveButton from './SaveButton';
import SafeImage from './SafeImage';

const CONDITION_LABELS: Record<string, string> = {
  NEW: 'New',
  LIKE_NEW: 'Like new',
  GOOD: 'Good',
  FAIR: 'Fair',
  WORN: 'Worn',
};

/**
 * A listing card for browse results and the home page.
 *
 * When `showSave` is set (logged-in user, not the owner), the card
 * carries a save toggle below the details — outside the card's
 * links, so there is no nested interactive element. Guests and
 * owners get no toggle on cards; guests are asked to log in on
 * the detail page instead.
 */
export default function ListingCard({
  listing,
  saved = false,
  showSave = false,
}: {
  listing: Listing;
  saved?: boolean;
  showSave?: boolean;
}): React.ReactElement {
  const firstImage = listing.images[0];
  return (
    <article className="group flex h-full flex-col overflow-hidden rounded-[1.4rem] border border-slate-200/90 bg-white shadow-card ring-1 ring-slate-900/[0.03] transition duration-300 hover:-translate-y-1 hover:border-cyan-700/30 hover:shadow-lift">
      <Link
        to={`/listings/${listing.slug}`}
        aria-label={`View ${listing.title}`}
        className="block overflow-hidden focus:outline-2 focus:outline-cyan-700"
      >
        {firstImage ? (
          <SafeImage
            src={listingImageSrc(firstImage.url)}
            fallbackLabel={listing.title}
            alt={firstImage.altText || listing.title}
            className="aspect-[4/3] w-full object-cover transition duration-500 group-hover:scale-[1.03]"
            loading="lazy"
          />
        ) : (
          <div className="bb-card-media flex aspect-[4/3] w-full items-center justify-center text-6xl font-extrabold text-white/85">
            {listing.title.charAt(0)}
          </div>
        )}
      </Link>
      <div className="flex flex-1 flex-col p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <h3 className="text-[1.05rem] font-semibold leading-snug text-slate-900">
            <Link to={`/listings/${listing.slug}`} className="hover:text-cyan-800">
              {listing.title}
            </Link>
          </h3>
          <span className="shrink-0 rounded-full bg-cyan-50 px-2.5 py-1 text-[0.7rem] font-bold uppercase tracking-wide text-cyan-800 ring-1 ring-cyan-700/10">
            {CONDITION_LABELS[listing.condition] ?? listing.condition}
          </span>
        </div>
        <p className="mt-2.5 text-lg font-extrabold tracking-tight text-cyan-800">
          {listing.lendingMode === 'FEE' && listing.optionalFee !== null
            ? `${listing.optionalFee} ${listing.feeCurrency}/day`
            : 'Free to borrow'}
        </p>
        <p className="mt-1 flex items-center gap-1.5 text-sm text-slate-500">
          <span aria-hidden="true" className="text-cyan-700">
            ⌖
          </span>
          {listing.pickupArea}
        </p>
        <p className="mt-auto flex items-center gap-2 mt-4 border-t border-slate-100 pt-3 text-sm text-slate-500 [margin-top:auto]">
          <span
            aria-hidden="true"
            className="flex h-6 w-6 items-center justify-center rounded-full bg-cyan-50 text-xs font-bold text-cyan-800"
          >
            {listing.owner.displayName.charAt(0)}
          </span>
          <Link
            to={`/users/${listing.owner.id}`}
            className="font-medium text-slate-700 hover:text-cyan-800 hover:underline"
          >
            {listing.owner.displayName}
          </Link>
        </p>
        {showSave ? (
          <div className="mt-3">
            <SaveButton listingId={listing.id} listingTitle={listing.title} initialSaved={saved} />
          </div>
        ) : null}
      </div>
    </article>
  );
}
