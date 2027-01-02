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
 * The whole card opens the listing: the title link is stretched
 * over the card with an ::after overlay (the accessible
 * stretched-link pattern — one real link, keyboard focus ring
 * around the card). The owner profile link and the save toggle
 * sit above that overlay (relative + z-10), so they keep working
 * on their own and nothing interactive is nested inside a link.
 * When `showSave` is set (logged-in user, not the owner), the
 * card carries a save toggle below the details. Guests and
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
    <article className="group relative flex h-full cursor-pointer flex-col overflow-hidden rounded-[1.8rem] border border-orange-100 bg-white shadow-card ring-1 ring-orange-900/[0.04] transition duration-300 hover:-translate-y-1.5 hover:border-orange-300 hover:shadow-lift active:translate-y-0">
      <div className="relative overflow-hidden">
        {firstImage ? (
          <SafeImage
            src={listingImageSrc(firstImage.url)}
            fallbackLabel={listing.title}
            alt={firstImage.altText || listing.title}
            className="aspect-[16/10] w-full object-cover saturate-[1.18] contrast-[1.07] transition duration-500 group-hover:scale-[1.055]"
            loading="lazy"
          />
        ) : (
          <div className="bb-card-media flex aspect-[16/10] w-full items-center justify-center text-6xl font-extrabold text-white/90">
            {listing.title.charAt(0)}
          </div>
        )}
        <div aria-hidden="true" className="bb-media-shade pointer-events-none absolute inset-0" />
        <p className="bb-price-chip absolute bottom-3 left-3 rounded-full px-3 py-1.5 text-sm font-extrabold tracking-tight text-[#7c2d12] ring-1 ring-orange-300/80">
          {listing.lendingMode === 'FEE' && listing.optionalFee !== null
            ? `${listing.optionalFee} ${listing.feeCurrency}/day`
            : 'Free to borrow'}
        </p>
      </div>
      <div className="flex flex-1 flex-col p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <h3 className="text-[1.05rem] font-semibold leading-snug text-slate-900">
            <Link
              to={`/listings/${listing.slug}`}
              className="transition hover:text-cyan-800 after:absolute after:inset-0 after:rounded-[1.8rem] focus:outline-none focus-visible:after:ring-4 focus-visible:after:ring-cyan-700/40"
            >
              {listing.title}
            </Link>
          </h3>
          <span className="shrink-0 rounded-full bb-tile-gloss bg-cyan-50 px-2.5 py-1 text-[0.7rem] font-bold uppercase tracking-wide text-cyan-800 ring-1 ring-cyan-700/10">
            {CONDITION_LABELS[listing.condition] ?? listing.condition}
          </span>
        </div>
        <p className="mt-2 flex items-center gap-1.5 text-sm font-medium text-slate-500">
          <span aria-hidden="true" className="text-cyan-700">
            ⌖
          </span>
          {listing.pickupArea}
        </p>
        <p className="mt-auto flex items-center gap-2 mt-4 border-t border-slate-100 pt-3 text-sm text-slate-500 [margin-top:auto]">
          <span
            aria-hidden="true"
            className="bb-card-media flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold text-white ring-1 ring-cyan-700/30"
          >
            {listing.owner.displayName.charAt(0)}
          </span>
          <Link
            to={`/users/${listing.owner.id}`}
            className="relative z-10 font-medium text-slate-700 hover:text-cyan-800 hover:underline"
          >
            {listing.owner.displayName}
          </Link>
        </p>
        {showSave ? (
          <div className="relative z-10 mt-3">
            <SaveButton listingId={listing.id} listingTitle={listing.title} initialSaved={saved} />
          </div>
        ) : null}
      </div>
    </article>
  );
}
