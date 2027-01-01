import type { Prisma } from '../generated/prisma/client';

/**
 * Listing response shapes (blueprint §5.2, §12.6).
 *
 * Public responses never contain the private replacement value,
 * the owner's email, or any exact address — pickupArea is an
 * approximate area by design. The owner view adds replacementValue
 * and the booking-terms lock flag.
 */

export interface ListingImageResponse {
  id: string;
  url: string;
  altText: string | null;
  sortOrder: number;
}

export interface ListingOwnerSummary {
  id: string;
  displayName: string;
  approximateArea: string | null;
  avatarUrl: string | null;
  /** True when an admin approved the owner's ID. The only
   * identity fact that is ever public. */
  idVerified: boolean;
}

export interface ListingCategorySummary {
  id: string;
  name: string;
  slug: string;
}

export interface ListingSummaryResponse {
  id: string;
  slug: string;
  title: string;
  description: string;
  condition: string;
  lendingMode: string;
  optionalFee: string | null;
  feeCurrency: string;
  depositAmount: string | null;
  brand: string | null;
  model: string | null;
  includedAccessories: string | null;
  pickupArea: string;
  rules: string | null;
  status: string;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  category: ListingCategorySummary;
  owner: ListingOwnerSummary;
  images: ListingImageResponse[];
  /** Owner queue count; present on My listings only. */
  pendingRequestCount?: number;
}

export interface ListingDetailResponse extends ListingSummaryResponse {
  /** Owner-only: the private replacement value. */
  replacementValue?: string | null;
  /** Owner-only: whether an approved-or-later booking locks the terms. */
  bookingTermsLocked?: boolean;
}

export type ListingWithRelations = Prisma.ListingGetPayload<{
  include: {
    category: true;
    owner: {
      include: { profile: true; identityVerification: { select: { status: true } } };
    };
    images: true;
  };
}>;

export function listingImageUrl(slug: string, imageId: string): string {
  return `/api/v1/listings/${slug}/images/${imageId}`;
}

function toImageResponse(
  slug: string,
  image: ListingWithRelations['images'][number],
): ListingImageResponse {
  return {
    id: image.id,
    url: listingImageUrl(slug, image.id),
    altText: image.altText,
    sortOrder: image.sortOrder,
  };
}

function toOwnerSummary(listing: ListingWithRelations): ListingOwnerSummary {
  return {
    id: listing.owner.id,
    displayName: listing.owner.displayName,
    approximateArea: listing.owner.profile?.approximateArea ?? null,
    avatarUrl:
      listing.owner.profile?.avatarKey === null || listing.owner.profile?.avatarKey === undefined
        ? null
        : `/api/v1/users/${listing.owner.id}/avatar`,
    idVerified: listing.owner.identityVerification?.status === 'APPROVED',
  };
}

/** Public summary: safe for guests, search results and cards. */
export function toListingSummary(listing: ListingWithRelations): ListingSummaryResponse {
  return {
    id: listing.id,
    slug: listing.slug,
    title: listing.title,
    description: listing.description,
    condition: listing.condition,
    lendingMode: listing.lendingMode,
    optionalFee: listing.optionalFee === null ? null : listing.optionalFee.toString(),
    feeCurrency: listing.feeCurrency,
    depositAmount: listing.depositAmount === null ? null : listing.depositAmount.toString(),
    brand: listing.brand,
    model: listing.model,
    includedAccessories: listing.includedAccessories,
    pickupArea: listing.pickupArea,
    rules: listing.rules,
    status: listing.status,
    publishedAt: listing.publishedAt === null ? null : listing.publishedAt.toISOString(),
    createdAt: listing.createdAt.toISOString(),
    updatedAt: listing.updatedAt.toISOString(),
    category: { id: listing.category.id, name: listing.category.name, slug: listing.category.slug },
    owner: toOwnerSummary(listing),
    images: [...listing.images]
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((image) => toImageResponse(listing.slug, image)),
  };
}

/** Detail view. Pass isOwner to include the private fields. */
export function toListingDetail(
  listing: ListingWithRelations,
  isOwner: boolean,
  bookingTermsLocked = false,
): ListingDetailResponse {
  const summary = toListingSummary(listing);
  if (!isOwner) return summary;
  return {
    ...summary,
    replacementValue:
      listing.replacementValue === null ? null : listing.replacementValue.toString(),
    bookingTermsLocked,
  };
}
