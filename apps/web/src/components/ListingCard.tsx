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
    <article className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
      <Link
        to={`/listings/${listing.slug}`}
        aria-label={`View ${listing.title}`}
        className="block focus:outline-2 focus:outline-cyan-700"
      >
        {firstImage ? (
          <SafeImage
            src={listingImageSrc(firstImage.url)}
            fallbackLabel={listing.title}
            alt={firstImage.altText || listing.title}
            className="aspect-[4/3] w-full object-cover"
            loading="lazy"
          />
        ) : (
          <div className="flex aspect-[4/3] w-full items-center justify-center bg-slate-100 text-4xl font-bold text-slate-500">
            {listing.title.charAt(0)}
          </div>
        )}
      </Link>
      <div className="p-4">
        <h3 className="text-base font-semibold leading-snug">
          <Link to={`/listings/${listing.slug}`} className="hover:text-cyan-800 hover:underline">
            {listing.title}
          </Link>
        </h3>
        <p className="mt-1 text-sm text-slate-600">
          {CONDITION_LABELS[listing.condition] ?? listing.condition} ·{' '}
          {listing.lendingMode === 'FEE' && listing.optionalFee !== null
            ? `${listing.optionalFee} ${listing.feeCurrency}/day`
            : 'Free to borrow'}
        </p>
        <p className="mt-1 text-sm text-slate-600">{listing.pickupArea}</p>
        <p className="mt-2 text-sm text-slate-500">
          by{' '}
          <Link
            to={`/users/${listing.owner.id}`}
            className="font-medium text-cyan-700 hover:underline"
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
