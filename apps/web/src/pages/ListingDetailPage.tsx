import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ApiError,
  API_BASE_URL,
  listingsApi,
  listingImageSrc,
  type Availability,
  type Listing,
} from '../lib/api';
import { useAuth } from '../lib/auth';
import { Alert } from '../components/ui';

const CONDITION_LABELS: Record<string, string> = {
  NEW: 'New',
  LIKE_NEW: 'Like new',
  GOOD: 'Good',
  FAIR: 'Fair',
  WORN: 'Worn',
};

function formatRange(startAt: string, endAt: string): string {
  const start = new Date(startAt);
  const end = new Date(endAt);
  const sameDay = start.toDateString() === end.toDateString();
  const day = new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
  if (sameDay) return day.format(start);
  return `${day.format(start)} – ${day.format(end)}`;
}

/** Public listing detail (blueprint §7): gallery, description,
 * condition, rules, availability, owner summary. The booking
 * request itself arrives in Phase 5 — the page says so honestly
 * instead of showing a button that does nothing. */
export default function ListingDetailPage(): React.ReactElement {
  const { slug } = useParams();
  const { user } = useAuth();
  const [listing, setListing] = useState<Listing | null>(null);
  const [availability, setAvailability] = useState<Availability | null>(null);
  const [selectedImage, setSelectedImage] = useState(0);
  const [status, setStatus] = useState<'loading' | 'ready' | 'not-found' | 'error'>('loading');

  useEffect(() => {
    let cancelled = false;
    async function load(): Promise<void> {
      setStatus('loading');
      try {
        const found = await listingsApi.getBySlug(slug ?? '');
        if (cancelled) return;
        setListing(found);
        setStatus('ready');
        const res = await listingsApi.getAvailability(found.id);
        if (!cancelled) setAvailability(res);
      } catch (err: unknown) {
        if (cancelled) return;
        setStatus(err instanceof ApiError && err.status === 404 ? 'not-found' : 'error');
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [slug]);

  if (status === 'loading') {
    return (
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <p className="text-sm text-slate-600">Loading listing…</p>
      </div>
    );
  }

  if (status === 'not-found' || listing === null) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <h1 className="text-2xl font-bold">Listing not found</h1>
        <p className="mt-2 text-sm text-slate-600">
          It may have been removed, or it is a draft you do not own.
        </p>
        <Link to="/browse" className="mt-4 inline-block font-medium text-cyan-700 hover:underline">
          Browse listings
        </Link>
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <Alert kind="error">Could not load this listing. Please try again.</Alert>
      </div>
    );
  }

  const isOwner = user !== null && user.id === listing.owner.id;
  // Clamp the selected photo when navigating between listings
  // with different photo counts (derived, not state).
  const mainImage = listing.images[Math.min(selectedImage, listing.images.length - 1)];
  const unavailable = [
    ...(availability?.blocks.map((b) => ({ ...b, kind: 'Blocked' })) ?? []),
    ...(availability?.bookedRanges.map((b) => ({ ...b, kind: 'Booked' })) ?? []),
  ].sort((a, b) => a.startAt.localeCompare(b.startAt));

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <Link to="/browse" className="text-sm font-medium text-cyan-700 hover:underline">
        ← Back to browse
      </Link>
      <div className="mt-4 grid gap-8 lg:grid-cols-3">
        <div className="lg:col-span-2">
          {mainImage ? (
            <img
              src={listingImageSrc(mainImage.url)}
              alt={mainImage.altText ?? listing.title}
              className="aspect-[4/3] w-full rounded-xl border border-slate-200 object-cover"
            />
          ) : (
            <div className="flex aspect-[4/3] w-full items-center justify-center rounded-xl border border-slate-200 bg-slate-100 text-6xl font-bold text-slate-300">
              {listing.title.charAt(0)}
            </div>
          )}
          {listing.images.length > 1 ? (
            <div className="mt-3 flex gap-2 overflow-x-auto" role="group" aria-label="Photos">
              {listing.images.map((image, index) => (
                <button
                  key={image.id}
                  type="button"
                  onClick={() => setSelectedImage(index)}
                  aria-label={`Show photo ${index + 1}`}
                  aria-pressed={index === selectedImage}
                  className={`shrink-0 overflow-hidden rounded-lg border-2 ${index === selectedImage ? 'border-cyan-700' : 'border-transparent'}`}
                >
                  <img
                    src={listingImageSrc(image.url)}
                    alt={image.altText ?? `Photo ${index + 1}`}
                    className="h-16 w-20 object-cover"
                  />
                </button>
              ))}
            </div>
          ) : null}

          <h1 className="mt-6 text-3xl font-bold">{listing.title}</h1>
          <p className="mt-2 text-sm text-slate-600">
            {CONDITION_LABELS[listing.condition] ?? listing.condition} · {listing.category.name} ·{' '}
            {listing.pickupArea}
          </p>
          <p className="mt-4 whitespace-pre-line leading-relaxed text-slate-800">
            {listing.description}
          </p>
          <dl className="mt-6 space-y-2 text-sm">
            {listing.brand !== null || listing.model !== null ? (
              <div className="flex gap-2">
                <dt className="font-medium text-slate-700">Brand / model</dt>
                <dd>{[listing.brand, listing.model].filter(Boolean).join(' ')}</dd>
              </div>
            ) : null}
            {listing.includedAccessories !== null ? (
              <div className="flex gap-2">
                <dt className="font-medium text-slate-700">Included</dt>
                <dd>{listing.includedAccessories}</dd>
              </div>
            ) : null}
            {listing.rules !== null ? (
              <div className="flex gap-2">
                <dt className="font-medium text-slate-700">Pickup rules</dt>
                <dd>{listing.rules}</dd>
              </div>
            ) : null}
          </dl>
        </div>

        <aside className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-lg font-bold">
              {listing.lendingMode === 'FEE' && listing.optionalFee !== null
                ? `${listing.optionalFee} ${listing.feeCurrency} (optional fee)`
                : 'Free to borrow'}
            </p>
            <p className="mt-1 text-sm text-slate-600">
              Status: {listing.status.charAt(0) + listing.status.slice(1).toLowerCase()}
            </p>
            {isOwner ? (
              <div className="mt-4 space-y-2">
                <p className="text-sm text-slate-600">This is your listing.</p>
                <Link
                  to={`/listings/${listing.slug}/edit`}
                  className="block rounded-lg bg-cyan-700 px-4 py-2 text-center text-sm font-semibold text-white hover:bg-cyan-600"
                >
                  Edit listing
                </Link>
                <Link
                  to="/my-listings"
                  className="block rounded-lg border border-slate-300 px-4 py-2 text-center text-sm font-medium text-slate-700 hover:bg-slate-100"
                >
                  My listings
                </Link>
              </div>
            ) : user === null ? (
              <div className="mt-4">
                <Link
                  to="/login"
                  className="block rounded-lg bg-cyan-700 px-4 py-2 text-center text-sm font-semibold text-white hover:bg-cyan-600"
                >
                  Log in to request this item
                </Link>
              </div>
            ) : (
              <div className="mt-4">
                <button
                  type="button"
                  disabled
                  className="w-full cursor-not-allowed rounded-lg bg-slate-200 px-4 py-2 text-sm font-semibold text-slate-500"
                >
                  Request to borrow
                </button>
                <p className="mt-2 text-sm text-slate-600">
                  Booking requests open in Phase 5. For now you can check the availability and the
                  owner’s details below.
                </p>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-semibold">Owner</h2>
            <div className="mt-3 flex items-center gap-3">
              {listing.owner.avatarUrl !== null ? (
                <img
                  src={`${API_BASE_URL}${listing.owner.avatarUrl}`}
                  alt=""
                  className="h-12 w-12 rounded-full object-cover"
                />
              ) : (
                <span
                  className="flex h-12 w-12 items-center justify-center rounded-full bg-cyan-700 text-lg font-bold text-white"
                  aria-hidden="true"
                >
                  {listing.owner.displayName.charAt(0)}
                </span>
              )}
              <div>
                <Link
                  to={`/users/${listing.owner.id}`}
                  className="font-medium text-cyan-700 hover:underline"
                >
                  {listing.owner.displayName}
                </Link>
                {listing.owner.approximateArea !== null ? (
                  <p className="text-sm text-slate-600">{listing.owner.approximateArea}</p>
                ) : null}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-semibold">Availability</h2>
            {availability === null ? (
              <p className="mt-2 text-sm text-slate-600">Loading…</p>
            ) : unavailable.length === 0 ? (
              <p className="mt-2 text-sm text-slate-600">
                No blocked dates right now. Booking opens in Phase 5.
              </p>
            ) : (
              <ul className="mt-2 space-y-1 text-sm text-slate-700">
                {unavailable.map((range, index) => (
                  <li key={`${range.startAt}-${index}`}>
                    {range.kind}: {formatRange(range.startAt, range.endAt)}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
