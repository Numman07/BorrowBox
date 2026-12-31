import type { Listing } from '../generated/prisma/client';

/** Durable agreement snapshot (S3): the exact listing terms a
 * borrower requested and, at approval, both parties agreed to.
 * Later listing edits never rewrite a past booking's bargain. */
export interface AgreementSnapshot {
  listingId: string;
  listingTitle: string;
  ownerId: string;
  lendingMode: string;
  optionalFee: string | null;
  feeCurrency: string;
  depositAmount: string | null;
  pickupArea: string;
  rules: string | null;
  includedAccessories: string | null;
  condition: string;
}

export function snapshotAgreement(listing: Listing): AgreementSnapshot {
  return {
    listingId: listing.id,
    listingTitle: listing.title,
    ownerId: listing.ownerId,
    lendingMode: listing.lendingMode,
    optionalFee: listing.optionalFee?.toString() ?? null,
    feeCurrency: listing.feeCurrency,
    depositAmount: listing.depositAmount?.toString() ?? null,
    pickupArea: listing.pickupArea,
    rules: listing.rules,
    includedAccessories: listing.includedAccessories,
    condition: listing.condition,
  };
}

/** Material terms only: title wording alone does not force a
 * renewed acceptance, money/rules/pickup/accessories do. */
export function agreementTermsChanged(
  requested: AgreementSnapshot,
  current: AgreementSnapshot,
): boolean {
  return (
    requested.lendingMode !== current.lendingMode ||
    requested.optionalFee !== current.optionalFee ||
    requested.feeCurrency !== current.feeCurrency ||
    requested.depositAmount !== current.depositAmount ||
    requested.pickupArea !== current.pickupArea ||
    requested.rules !== current.rules ||
    requested.includedAccessories !== current.includedAccessories ||
    requested.ownerId !== current.ownerId
  );
}
