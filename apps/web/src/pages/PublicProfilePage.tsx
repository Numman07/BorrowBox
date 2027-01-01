import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ApiError,
  reviewsApi,
  usersApi,
  API_BASE_URL,
  type Listing,
  type PublicReviews,
  type PublicUser,
} from '../lib/api';
import ListingCard from '../components/ListingCard';
import { useAuth } from '../lib/auth';
import ReportForm from '../components/ReportForm';
import SafeImage from '../components/SafeImage';
import { IdVerifiedBadge } from '../components/IdentityVerification';

/** A user's public profile (blueprint §12.6): only public fields.
 * Suspended and deletion-pending accounts are hidden (404). */
export default function PublicProfilePage(): React.ReactElement {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const [profile, setProfile] = useState<PublicUser | null>(null);
  const [reviews, setReviews] = useState<PublicReviews | null>(null);
  const [listings, setListings] = useState<Listing[] | null>(null);
  const [blocked, setBlocked] = useState<boolean | null>(null);
  const [blockBusy, setBlockBusy] = useState(false);
  const [blockError, setBlockError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (id === undefined) return;
    let cancelled = false;
    void usersApi
      .getPublic(id)
      .then((result) => {
        if (!cancelled) setProfile(result);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        if (error instanceof ApiError && error.status === 404) setNotFound(true);
        else setFailed(true);
      });
    void usersApi
      .listPublicListings(id)
      .then((result) => {
        if (!cancelled) setListings(result.items);
      })
      .catch(() => {
        // Listings are secondary: the profile still renders
        // without them.
      });
    if (user !== null && user.id !== id) {
      void usersApi
        .listBlocks()
        .then((result) => {
          if (!cancelled) setBlocked(result.items.some((item) => item.id === id));
        })
        .catch(() => {
          // Block state is secondary.
        });
    }
    void reviewsApi
      .listForUser(id)
      .then((result) => {
        if (!cancelled) setReviews(result);
      })
      .catch(() => {
        // Reviews are secondary: the profile still renders
        // without them.
      });
    return () => {
      cancelled = true;
    };
  }, [id, user]);

  return (
    <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
      <div className="mx-auto max-w-2xl">
        {profile === null && !notFound && !failed ? (
          <p className="text-sm text-slate-600" role="status">
            Loading profile…
          </p>
        ) : notFound ? (
          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <h1 className="text-xl font-bold">User not found</h1>
            <p className="mt-2 text-sm text-slate-600">
              This profile does not exist or is not public.
            </p>
            <p className="mt-4 text-sm">
              <Link to="/" className="font-medium text-cyan-700 hover:underline">
                Back to home
              </Link>
            </p>
          </div>
        ) : failed ? (
          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <h1 className="text-xl font-bold">Could not load this profile</h1>
            <p className="mt-2 text-sm text-slate-600">Please try again later.</p>
          </div>
        ) : profile !== null ? (
          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
            <div className="flex items-center gap-4">
              {profile.avatarUrl !== null ? (
                <SafeImage
                  src={`${API_BASE_URL}${profile.avatarUrl}`}
                  fallbackLabel={profile.displayName}
                  alt={`Profile photo of ${profile.displayName}`}
                  className="h-20 w-20 rounded-full object-cover"
                />
              ) : (
                <span
                  className="flex h-20 w-20 items-center justify-center rounded-full bg-slate-200 text-2xl font-bold text-slate-500"
                  aria-hidden="true"
                >
                  {profile.displayName.charAt(0).toUpperCase()}
                </span>
              )}
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-2xl font-bold">{profile.displayName}</h1>
                  {profile.idVerified ? <IdVerifiedBadge /> : null}
                </div>
                <p className="mt-1 text-sm text-slate-600">
                  Member since {new Date(profile.memberSince).toLocaleDateString()}
                </p>
              </div>
            </div>
            {profile.bio !== null ? <p className="mt-6 text-slate-700">{profile.bio}</p> : null}
            {profile.approximateArea !== null ? (
              <p className="mt-4 text-sm text-slate-600">
                <span className="font-medium text-slate-900">Area: </span>
                {profile.approximateArea}
              </p>
            ) : null}
            {listings !== null ? (
              <div className="mt-6">
                <h2 className="text-base font-semibold">Listings by {profile.displayName}</h2>
                {listings.length === 0 ? (
                  <p className="mt-2 text-sm text-slate-600">
                    No published listings right now.{' '}
                    <Link to="/browse" className="font-medium text-cyan-700 hover:underline">
                      Browse listings
                    </Link>{' '}
                    from other members.
                  </p>
                ) : (
                  <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
                    {listings.map((listing) => (
                      <ListingCard key={listing.id} listing={listing} />
                    ))}
                  </div>
                )}
              </div>
            ) : null}
            {user === null || user.id !== profile.id ? (
              <div className="mt-6 border-t border-slate-100 pt-4">
                <h2 className="text-base font-semibold">Something wrong with this member?</h2>
                <p className="mt-1 text-sm text-slate-600">
                  If this member breaks the rules, report them. A moderator reviews every report.
                </p>
                <div className="mt-3">
                  <ReportForm targetType="USER" targetId={profile.id} targetLabel="user" />
                </div>
                {user !== null && blocked !== null ? (
                  <div className="mt-4">
                    <button
                      type="button"
                      disabled={blockBusy}
                      onClick={() => {
                        setBlockBusy(true);
                        setBlockError(null);
                        const action = blocked
                          ? usersApi.unblock(profile.id)
                          : usersApi.block(profile.id);
                        void action
                          .then((result) => setBlocked(result.blocked))
                          .catch((error: unknown) =>
                            setBlockError(
                              error instanceof ApiError
                                ? error.message
                                : 'Could not update the block. Please try again.',
                            ),
                          )
                          .finally(() => setBlockBusy(false));
                      }}
                      className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:bg-slate-100"
                    >
                      {blocked ? `Unblock ${profile.displayName}` : `Block ${profile.displayName}`}
                    </button>
                    <p className="mt-2 text-sm text-slate-600">
                      {blocked
                        ? 'This member cannot request your listings or message you.'
                        : 'Blocking stops this member requesting your listings or messaging you.'}
                    </p>
                    {blockError !== null ? (
                      <p className="mt-2 text-sm text-red-700" role="alert">
                        {blockError}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
        {profile !== null && reviews !== null ? (
          <div className="mx-auto mt-6 max-w-2xl rounded-xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
            <h2 className="text-lg font-semibold">Reviews</h2>
            {reviews.averageRating !== null ? (
              <p className="mt-2 text-sm text-slate-700">
                <span className="font-semibold">{reviews.averageRating.toFixed(1)} out of 5</span>{' '}
                from {reviews.reviewCount} approved{' '}
                {reviews.reviewCount === 1 ? 'review' : 'reviews'}
              </p>
            ) : (
              <p className="mt-2 text-sm text-slate-600">
                {reviews.reviewCount === 0
                  ? 'No reviews yet.'
                  : `${reviews.reviewCount} approved ${reviews.reviewCount === 1 ? 'review' : 'reviews'} so far — an average appears once there are at least 3.`}
              </p>
            )}
            {reviews.reviews.length > 0 ? (
              <ul className="mt-4 space-y-4">
                {reviews.reviews.map((review) => (
                  <li
                    key={review.id}
                    className="border-t border-slate-100 pt-4 first:border-t-0 first:pt-0"
                  >
                    <p className="text-sm">
                      <span className="font-semibold">{review.rating} out of 5</span>
                      {' · '}
                      {review.reviewerDisplayName}
                      {' · '}
                      {new Date(review.createdAt).toLocaleDateString()}
                    </p>
                    {review.comment !== null ? (
                      <p className="mt-1 text-sm text-slate-700">{review.comment}</p>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
