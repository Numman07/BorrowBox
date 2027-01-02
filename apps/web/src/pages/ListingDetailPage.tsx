import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ApiError,
  API_BASE_URL,
  listingsApi,
  listingImageSrc,
  savedApi,
  type Availability,
  type Listing,
} from '../lib/api';
import { useAuth } from '../lib/auth';
import { usePageMeta } from '../lib/usePageMeta';
import { Alert, Skeleton } from '../components/ui';
import BookingRequestForm from '../components/BookingRequestForm';
import SaveButton from '../components/SaveButton';
import ReportForm from '../components/ReportForm';
import SafeImage from '../components/SafeImage';
import ResendVerification from '../components/ResendVerification';
import { IdVerifiedBadge } from '../components/IdentityVerification';
import { identityApi, type MyIdentityStatus } from '../lib/api';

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
 * condition, rules, availability, owner summary and — for a
 * logged-in non-owner — the real booking request form (Phase 5). */
export default function ListingDetailPage(): React.ReactElement {
  const { slug } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [listing, setListing] = useState<Listing | null>(null);
  const [availability, setAvailability] = useState<Availability | null>(null);
  const [selectedImage, setSelectedImage] = useState(0);
  const [saved, setSaved] = useState(false);
  const [identity, setIdentity] = useState<MyIdentityStatus | null>(null);
  usePageMeta(
    listing ? `${listing.title} to Borrow — BorrowBox` : undefined,
    listing ? listing.description.slice(0, 155) : undefined,
  );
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
        // Saved state is best-effort: a failure here must not
        // block the listing itself.
        if (user !== null && user.id !== found.owner.id) {
          identityApi
            .getMine()
            .then((result) => {
              if (!cancelled) setIdentity(result);
            })
            .catch(() => undefined);
          savedApi
            .isSaved(found.id)
            .then((flag) => {
              if (!cancelled) setSaved(flag.saved);
            })
            .catch(() => undefined);
        }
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
  }, [slug, user]);

  if (status === 'loading') {
    return (
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6" aria-live="polite">
        <Skeleton className="h-8 w-2/3" />
        <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_360px]">
          <Skeleton className="aspect-[4/3] w-full" />
          <div className="space-y-3">
            <Skeleton className="h-6 w-full" />
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-10 w-full" />
          </div>
        </div>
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
      <Link
        to="/browse"
        className="inline-flex items-center gap-1 text-sm font-semibold text-cyan-800 hover:underline"
      >
        ← Back to browse
      </Link>
      <div className="mt-5 grid gap-10 lg:grid-cols-3">
        <div className="lg:col-span-2">
          {mainImage ? (
            <SafeImage
              src={listingImageSrc(mainImage.url)}
              fallbackLabel={listing.title}
              alt={mainImage.altText ?? listing.title}
              className="aspect-[4/3] w-full rounded-[1.95rem] border border-orange-100 object-cover saturate-[1.18] contrast-[1.07] shadow-lift ring-1 ring-orange-900/[0.05]"
            />
          ) : (
            <div className="bb-card-media flex aspect-[4/3] w-full items-center justify-center rounded-[1.85rem] border border-slate-200/80 text-7xl font-extrabold text-white/90 shadow-lift">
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
                  className={`shrink-0 overflow-hidden rounded-2xl border-2 transition duration-200 hover:-translate-y-0.5 ${index === selectedImage ? 'border-cyan-700 shadow-card' : 'border-transparent opacity-75 hover:opacity-100'}`}
                >
                  <SafeImage
                    src={listingImageSrc(image.url)}
                    fallbackLabel={listing.title}
                    alt={image.altText ?? `Photo ${index + 1}`}
                    className="h-16 w-20 object-cover"
                  />
                </button>
              ))}
            </div>
          ) : null}

          <h1 className="mt-8 text-[2.35rem] font-extrabold leading-[1.08] tracking-tight text-slate-900 sm:text-[2.7rem]">
            {listing.title}
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            {CONDITION_LABELS[listing.condition] ?? listing.condition} · {listing.category.name} ·{' '}
            {listing.pickupArea}
          </p>
          <p className="mt-4 max-w-prose whitespace-pre-line text-[1.02rem] leading-relaxed text-slate-700">
            {listing.description}
          </p>
          <dl className="bb-surface mt-8 space-y-3 rounded-[1.7rem] border border-orange-100 p-6 text-sm">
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
          <div className="bb-surface rounded-[1.7rem] border border-orange-100 p-6 lg:sticky lg:top-24">
            <p className="text-[1.85rem] font-extrabold tracking-tight text-[#7c2d12]">
              {listing.lendingMode === 'FEE' && listing.optionalFee !== null
                ? `${listing.optionalFee} ${listing.feeCurrency} per day`
                : 'Free to borrow'}
            </p>
            {listing.depositAmount !== null ? (
              <p className="mt-1 text-sm text-slate-600">
                Refundable deposit: {listing.depositAmount} {listing.feeCurrency} (settled directly
                with the owner; BorrowBox never holds money)
              </p>
            ) : null}
            <p className="mt-1 text-sm text-slate-600">
              Status: {listing.status.charAt(0) + listing.status.slice(1).toLowerCase()}
            </p>
            {isOwner ? (
              <div className="mt-4 space-y-2">
                <p className="text-sm text-slate-600">This is your listing.</p>
                <Link
                  to={`/listings/${listing.slug}/edit`}
                  className="bb-btn-gloss block rounded-full bg-cyan-700 px-4 py-3.5 text-center text-sm font-semibold text-white transition duration-200 hover:-translate-y-0.5 hover:bg-cyan-800 active:translate-y-0"
                >
                  Edit listing
                </Link>
                <Link
                  to="/my-listings"
                  className="bb-surface block rounded-full border border-slate-300 px-4 py-3.5 text-center text-sm font-semibold text-slate-700 transition duration-200 hover:border-cyan-700/40 hover:text-cyan-800"
                >
                  My listings
                </Link>
              </div>
            ) : user === null ? (
              <div className="mt-4">
                <Link
                  to="/login"
                  className="bb-btn-gloss block rounded-full bg-cyan-700 px-4 py-3.5 text-center text-sm font-semibold text-white transition duration-200 hover:-translate-y-0.5 hover:bg-cyan-800 active:translate-y-0"
                >
                  Log in to request this item
                </Link>
              </div>
            ) : !user.emailVerified ? (
              <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                <p className="font-medium">One step left: confirm your email</p>
                <p className="mt-1">
                  Open the email we sent to <strong>{user.email}</strong> and tap the link inside.
                  Then you can request this item. Check the spam folder if you cannot find it.
                </p>
                <ResendVerification className="mt-3 block" />
              </div>
            ) : identity !== null && identity.status !== 'APPROVED' ? (
              <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                <p className="font-medium">Verify your ID to borrow</p>
                <p className="mt-1">
                  {identity.status === 'PENDING'
                    ? 'Your ID photo is waiting for review. We will notify you when it is approved — then you can request this item.'
                    : 'Borrowing needs a one-time ID check so owners know who has their item. It takes a minute.'}
                </p>
                {identity.status !== 'PENDING' ? (
                  <Link
                    to="/profile#identity-verification"
                    className="bb-btn-gloss mt-3 block rounded-full bg-cyan-700 px-4 py-2.5 text-center font-semibold text-white transition duration-200 hover:bg-cyan-800"
                  >
                    Verify my ID
                  </Link>
                ) : null}
              </div>
            ) : (
              <div className="mt-4 space-y-3">
                <SaveButton
                  listingId={listing.id}
                  listingTitle={listing.title}
                  initialSaved={saved}
                />
                {listing.status === 'PUBLISHED' ? (
                  <BookingRequestForm
                    listingId={listing.id}
                    rules={listing.rules}
                    feePerDay={listing.lendingMode === 'FEE' ? listing.optionalFee : null}
                    feeCurrency={listing.feeCurrency}
                    onRequested={(booking) => void navigate(`/bookings/${booking.id}`)}
                  />
                ) : (
                  <p className="text-sm text-slate-600">
                    This listing is not available to borrow right now.
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="bb-surface rounded-[1.7rem] border border-orange-100 p-6 lg:sticky lg:top-24">
            <h2 className="text-base font-semibold">Owner</h2>
            <div className="mt-3 flex items-center gap-3">
              {listing.owner.avatarUrl !== null ? (
                <SafeImage
                  src={`${API_BASE_URL}${listing.owner.avatarUrl}`}
                  fallbackLabel={listing.owner.displayName}
                  alt=""
                  className="h-12 w-12 rounded-full object-cover"
                />
              ) : (
                <span
                  className="bb-card-media flex h-12 w-12 items-center justify-center rounded-full text-lg font-extrabold text-white ring-1 ring-cyan-700/30"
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
                {listing.owner.idVerified ? (
                  <p className="mt-1">
                    <IdVerifiedBadge />
                  </p>
                ) : null}
                {listing.owner.approximateArea !== null ? (
                  <p className="text-sm text-slate-600">{listing.owner.approximateArea}</p>
                ) : null}
              </div>
            </div>
          </div>

          <div className="bb-surface rounded-[1.7rem] border border-orange-100 p-6 lg:sticky lg:top-24">
            <h2 className="text-base font-semibold">Availability</h2>
            {availability === null ? (
              <p className="mt-2 text-sm text-slate-600">Loading…</p>
            ) : unavailable.length === 0 ? (
              <p className="mt-2 text-sm text-slate-600">No blocked dates right now.</p>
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

          {!isOwner ? (
            <div className="bb-surface rounded-[1.7rem] border border-orange-100 p-6 lg:sticky lg:top-24">
              <h2 className="text-base font-semibold">Something wrong?</h2>
              <p className="mt-1 text-sm text-slate-600">
                If this listing breaks the rules or looks unsafe, report it. A moderator reviews
                every report.
              </p>
              <div className="mt-3">
                <ReportForm targetType="LISTING" targetId={listing.id} targetLabel="listing" />
              </div>
            </div>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
