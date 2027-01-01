import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ApiError,
  listingsApi,
  listingImageSrc,
  type AvailabilityBlock,
  type Category,
  type CreateListingInput,
  type Listing,
  type ListingImage,
  type UpdateListingInput,
} from '../lib/api';
import { useAuth } from '../lib/auth';
import { Alert, Field, SubmitButton, inputClassName } from '../components/ui';
import SafeImage from '../components/SafeImage';

const CONDITIONS = [
  { value: 'NEW', label: 'New' },
  { value: 'LIKE_NEW', label: 'Like new' },
  { value: 'GOOD', label: 'Good' },
  { value: 'FAIR', label: 'Fair' },
  { value: 'WORN', label: 'Worn' },
] as const;

function toInputValue(iso: string): string {
  const date = new Date(iso);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

interface BlockDraft {
  key: string;
  startAt: string;
  endAt: string;
  reason: string;
}

/**
 * Create and edit listings (blueprint §5.2, §7).
 *
 * Create mode (/listings/new) saves a DRAFT, then moves to the
 * edit page where photos and availability are managed. Edit mode
 * (/listings/:slug/edit) loads the listing by slug — slugs never
 * change, so the edit link stays stable. Optional fields are
 * omitted when empty: the API cannot clear a field via PATCH in
 * this phase, so an emptied optional field keeps its old value.
 */
export default function ListingFormPage(): React.ReactElement {
  const { slug } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, loading: authLoading } = useAuth();
  const isEdit = slug !== undefined;

  const [categories, setCategories] = useState<Category[]>([]);
  const [listing, setListing] = useState<Listing | null>(null);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'not-found' | 'error'>(
    isEdit ? 'loading' : 'ready',
  );

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [condition, setCondition] = useState('GOOD');
  const [lendingMode, setLendingMode] = useState('FREE');
  const [optionalFee, setOptionalFee] = useState('');
  const [depositAmount, setDepositAmount] = useState('');
  const [brand, setBrand] = useState('');
  const [model, setModel] = useState('');
  const [replacementValue, setReplacementValue] = useState('');
  const [includedAccessories, setIncludedAccessories] = useState('');
  const [pickupArea, setPickupArea] = useState('');
  const pickupPrefilled = useRef(false);
  const [rules, setRules] = useState('');

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(
    searchParams.get('created') === '1'
      ? 'Listing created as a draft. Add photos below, then publish it.'
      : null,
  );
  const [busy, setBusy] = useState(false);
  const initialized = useRef(false);

  const [images, setImages] = useState<ListingImage[]>([]);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const [blocks, setBlocks] = useState<BlockDraft[]>([]);
  const [blocksError, setBlocksError] = useState<string | null>(null);
  const [blocksNotice, setBlocksNotice] = useState<string | null>(null);
  const [savingBlocks, setSavingBlocks] = useState(false);

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  // Phase 9: keyboard focus for the inline delete confirm (same
  // pattern as MyListingsPage): focus the confirm button when it
  // appears, return focus to Delete on cancel. The previous-value
  // guard keeps the effect from stealing focus on first mount.
  const confirmDeleteButtonRef = useRef<HTMLButtonElement | null>(null);
  const deleteButtonRef = useRef<HTMLButtonElement | null>(null);
  const wasConfirming = useRef(false);

  useEffect(() => {
    if (confirmDelete) {
      wasConfirming.current = true;
      confirmDeleteButtonRef.current?.focus();
    } else if (wasConfirming.current) {
      wasConfirming.current = false;
      deleteButtonRef.current?.focus();
    }
  }, [confirmDelete]);

  useEffect(() => {
    let cancelled = false;
    void listingsApi
      .listCategories()
      .then((res) => {
        if (!cancelled) setCategories(res.categories);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!isEdit) return;
    let cancelled = false;
    void listingsApi
      .getBySlug(slug ?? '')
      .then((found) => {
        if (cancelled) return;
        setListing(found);
        setLoadState('ready');
        return listingsApi.getAvailability(found.id).then((res) => {
          if (cancelled) return;
          setBlocks(
            res.blocks.map((block, index) => ({
              key: `saved-${index}`,
              startAt: toInputValue(block.startAt),
              endAt: toInputValue(block.endAt),
              reason: block.reason ?? '',
            })),
          );
        });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setLoadState(err instanceof ApiError && err.status === 404 ? 'not-found' : 'error');
      });
    return () => {
      cancelled = true;
    };
  }, [isEdit, slug]);

  useEffect(() => {
    if (!isEdit && !pickupPrefilled.current && user?.profile?.approximateArea) {
      pickupPrefilled.current = true;
      setPickupArea(user.profile.approximateArea);
    }
  }, [isEdit, user]);

  useEffect(() => {
    if (listing === null || initialized.current) return;
    initialized.current = true;
    setTitle(listing.title);
    setDescription(listing.description);
    setCategoryId(listing.category.id);
    setCondition(listing.condition);
    setLendingMode(listing.lendingMode);
    setOptionalFee(listing.optionalFee ?? '');
    setDepositAmount(listing.depositAmount ?? '');
    setBrand(listing.brand ?? '');
    setModel(listing.model ?? '');
    setReplacementValue(listing.replacementValue ?? '');
    setIncludedAccessories(listing.includedAccessories ?? '');
    setPickupArea(listing.pickupArea);
    setRules(listing.rules ?? '');
    setImages(listing.images);
  }, [listing]);

  if (authLoading) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
        <p className="text-sm text-slate-600">Loading…</p>
      </div>
    );
  }
  if (user === null) return <Navigate to="/login" replace />;
  if (loadState === 'loading') {
    return (
      <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
        <p className="text-sm text-slate-600">Loading listing…</p>
      </div>
    );
  }
  if (loadState === 'not-found' || (isEdit && listing === null)) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
        <h1 className="text-2xl font-bold">Listing not found</h1>
        <p className="mt-2 text-sm text-slate-600">
          It may have been removed, or you do not own it.
        </p>
        <Link
          to="/my-listings"
          className="mt-4 inline-block font-medium text-cyan-700 hover:underline"
        >
          My listings
        </Link>
      </div>
    );
  }
  if (loadState === 'error') {
    return (
      <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
        <Alert kind="error">Could not load this listing. Please try again.</Alert>
      </div>
    );
  }

  const locked = listing?.bookingTermsLocked === true;

  function fieldError(field: string): string | undefined {
    return fieldErrors[field];
  }

  async function onSubmit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setFieldErrors({});
    setGeneralError(null);
    setNotice(null);
    const errors: Record<string, string> = {};
    if (title.trim().length < 5) errors['title'] = 'Title must be at least 5 characters.';
    if (description.trim().length < 30)
      errors['description'] = 'Description must be at least 30 characters.';
    if (categoryId === '') errors['categoryId'] = 'Choose a category.';
    if (pickupArea.trim().length < 1) errors['pickupArea'] = 'Pickup area is required.';
    const feeNumber = optionalFee.trim() === '' ? undefined : Number(optionalFee);
    const depositNumber = depositAmount.trim() === '' ? undefined : Number(depositAmount);
    if (depositNumber !== undefined && (Number.isNaN(depositNumber) || depositNumber < 0)) {
      errors['depositAmount'] = 'Deposit must not be negative.';
    }
    if (
      lendingMode === 'FEE' &&
      (feeNumber === undefined || Number.isNaN(feeNumber) || feeNumber <= 0)
    ) {
      errors['optionalFee'] = 'A paid listing needs a fee greater than 0.';
    }
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }
    const data: CreateListingInput = {
      title: title.trim(),
      description: description.trim(),
      categoryId,
      condition,
      lendingMode,
      ...(lendingMode === 'FEE' && feeNumber !== undefined ? { optionalFee: feeNumber } : {}),
      ...(lendingMode === 'FEE' ? { feeCurrency: 'BDT' } : {}),
      ...(depositNumber !== undefined ? { depositAmount: depositNumber } : {}),
      ...(brand.trim() !== '' ? { brand: brand.trim() } : {}),
      ...(model.trim() !== '' ? { model: model.trim() } : {}),
      ...(replacementValue.trim() !== '' && !Number.isNaN(Number(replacementValue))
        ? { replacementValue: Number(replacementValue) }
        : {}),
      ...(includedAccessories.trim() !== ''
        ? { includedAccessories: includedAccessories.trim() }
        : {}),
      pickupArea: pickupArea.trim(),
      ...(rules.trim() !== '' ? { rules: rules.trim() } : {}),
    };
    // Locked booking terms are not sent at all: the server keeps
    // the stored values, so a title-only save cannot be rejected
    // for resubmitting unchanged locked fields.
    const payload: UpdateListingInput =
      isEdit && locked
        ? {
            title: data.title,
            description: data.description,
            categoryId: data.categoryId,
            condition: data.condition,
            ...(data.brand !== undefined ? { brand: data.brand } : {}),
            ...(data.model !== undefined ? { model: data.model } : {}),
            ...(data.replacementValue !== undefined
              ? { replacementValue: data.replacementValue }
              : {}),
          }
        : data;
    setBusy(true);
    try {
      if (isEdit && listing !== null) {
        const saved = await listingsApi.update(listing.id, payload);
        setListing(saved);
        setNotice('Your listing has been saved.');
      } else {
        const created = await listingsApi.create(data);
        try {
          for (const file of selectedFiles) {
            await listingsApi.uploadImage(created.id, file);
          }
          await listingsApi.publish(created.id);
          void navigate(`/listings/${created.slug}`);
        } catch {
          // The draft is saved; finish photos/publish on the edit
          // page instead of losing the entered details.
          void navigate(`/listings/${created.slug}/edit?created=1`);
        }
      }
    } catch (err) {
      if (err instanceof ApiError) {
        const next: Record<string, string> = {};
        for (const detail of err.details) next[detail.field] = detail.message;
        setFieldErrors(next);
        setGeneralError(
          next['categoryId'] === undefined && Object.keys(next).length === 0 ? err.message : null,
        );
        if (Object.keys(next).length > 0 && err.message !== '') setGeneralError(err.message);
      } else {
        setGeneralError('Could not save the listing. Please try again.');
      }
    } finally {
      setBusy(false);
    }
  }

  async function onUpload(): Promise<void> {
    if (listing === null || selectedFiles.length === 0) return;
    setUploading(true);
    setUploadError(null);
    const uploadedFiles: File[] = [];
    try {
      for (const file of selectedFiles) {
        const uploaded = await listingsApi.uploadImage(listing.id, file);
        setImages((current) => [...current, uploaded]);
        uploadedFiles.push(file);
      }
      setNotice('Photos uploaded.');
    } catch (err) {
      setUploadError(err instanceof ApiError ? err.message : 'Upload failed. Please try again.');
      if (uploadedFiles.length > 0) {
        setNotice(
          `${uploadedFiles.length} photo${uploadedFiles.length === 1 ? '' : 's'} uploaded before the failure. The remaining file is still selected.`,
        );
      }
    } finally {
      // Keep only the files that did not upload, so retrying
      // never uploads the same photo twice.
      setSelectedFiles((current) => current.filter((file) => !uploadedFiles.includes(file)));
      setUploading(false);
    }
  }

  async function onDeleteImage(imageId: string): Promise<void> {
    if (listing === null) return;
    try {
      await listingsApi.deleteImage(listing.id, imageId);
      setImages((current) => current.filter((image) => image.id !== imageId));
    } catch (err) {
      setUploadError(err instanceof ApiError ? err.message : 'Could not remove the photo.');
    }
  }

  async function onSaveBlocks(): Promise<void> {
    if (listing === null) return;
    setSavingBlocks(true);
    setBlocksError(null);
    setBlocksNotice(null);
    try {
      const payload: Array<{ startAt: string; endAt: string; reason?: string }> = blocks.map(
        (block) => ({
          startAt: new Date(block.startAt).toISOString(),
          endAt: new Date(block.endAt).toISOString(),
          ...(block.reason.trim() !== '' ? { reason: block.reason.trim() } : {}),
        }),
      );
      const saved = await listingsApi.replaceBlocks(listing.id, payload);
      setBlocks(
        saved.blocks.map((block: AvailabilityBlock, index: number) => ({
          key: `saved-${index}`,
          startAt: toInputValue(block.startAt),
          endAt: toInputValue(block.endAt),
          reason: block.reason ?? '',
        })),
      );
      setBlocksNotice('Availability saved.');
    } catch (err) {
      if (err instanceof ApiError) {
        const detail = err.details[0];
        setBlocksError(detail !== undefined ? detail.message : err.message);
      } else {
        setBlocksError('Could not save availability. Please try again.');
      }
    } finally {
      setSavingBlocks(false);
    }
  }

  async function onStatusAction(action: 'publish' | 'pause' | 'archive'): Promise<void> {
    if (listing === null) return;
    setActionBusy(true);
    setGeneralError(null);
    try {
      const saved =
        action === 'publish'
          ? await listingsApi.publish(listing.id)
          : action === 'pause'
            ? await listingsApi.pause(listing.id)
            : await listingsApi.archive(listing.id);
      setListing(saved);
      setNotice(
        action === 'publish'
          ? 'Listing published.'
          : action === 'pause'
            ? 'Listing paused.'
            : 'Listing archived.',
      );
    } catch (err) {
      setGeneralError(
        err instanceof ApiError ? err.message : 'That did not work. Please try again.',
      );
    } finally {
      setActionBusy(false);
    }
  }

  async function onDelete(): Promise<void> {
    if (listing === null) return;
    setActionBusy(true);
    try {
      await listingsApi.remove(listing.id);
      void navigate('/my-listings');
    } catch (err) {
      setGeneralError(err instanceof ApiError ? err.message : 'Could not delete the listing.');
      setConfirmDelete(false);
    } finally {
      setActionBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
      <h1 className="text-2xl font-bold">{isEdit ? 'Edit listing' : 'Create a listing'}</h1>
      <p className="mt-1 text-sm text-slate-600">
        {isEdit
          ? 'Change the details below. The web address of your listing never changes.'
          : 'Only 4 things are required: title, description, category and pickup area. Add photos here too — everything on one page.'}
      </p>
      {!isEdit ? (
        <ol className="mt-3 flex flex-wrap gap-2 text-sm font-medium text-slate-700">
          <li className="rounded-full bg-cyan-700 px-3 py-1 text-white">1. Item details</li>
          <li className="rounded-full border border-slate-300 bg-white px-3 py-1">2. Add photos</li>
          <li className="rounded-full border border-slate-300 bg-white px-3 py-1">3. Publish</li>
        </ol>
      ) : null}

      {notice !== null ? (
        <div className="mt-4">
          <Alert kind="success">{notice}</Alert>
        </div>
      ) : null}
      {generalError !== null ? (
        <div className="mt-4">
          <Alert kind="error">{generalError}</Alert>
        </div>
      ) : null}
      {locked ? (
        <div className="mt-4">
          <Alert kind="info">
            This listing has an approved booking, so its pickup area, pickup rules, fee and included
            accessories are locked until that booking ends.
          </Alert>
        </div>
      ) : null}

      <form
        className="mt-6 space-y-5 rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
        onSubmit={(event) => void onSubmit(event)}
        noValidate
      >
        <Field label="Title" error={fieldError('title')}>
          <input
            type="text"
            className={inputClassName}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="e.g. Cordless power drill"
          />
        </Field>
        <Field label="Description" error={fieldError('description')}>
          <textarea
            rows={5}
            className={inputClassName}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="What is it, what condition is it in, what should borrowers know? (at least 30 characters)"
          />
        </Field>
        <p className="-mt-3 text-xs text-slate-500">
          {description.trim().length} / 30 characters minimum
        </p>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="Category" error={fieldError('categoryId')}>
            <select
              className={inputClassName}
              value={categoryId}
              onChange={(event) => setCategoryId(event.target.value)}
            >
              <option value="">Choose a category</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Condition" error={fieldError('condition')}>
            <select
              className={inputClassName}
              value={condition}
              onChange={(event) => setCondition(event.target.value)}
            >
              {CONDITIONS.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <fieldset className="rounded-lg border border-slate-200 p-4">
          <legend className="px-1 text-sm font-medium text-slate-700">Lending mode</legend>
          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="lendingMode"
                value="FREE"
                checked={lendingMode === 'FREE'}
                disabled={locked}
                onChange={() => setLendingMode('FREE')}
              />
              Free to borrow
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="lendingMode"
                value="FEE"
                checked={lendingMode === 'FEE'}
                disabled={locked}
                onChange={() => setLendingMode('FEE')}
              />
              Optional fee
            </label>
          </div>
          {lendingMode === 'FEE' ? (
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Field label="Fee (BDT)" error={fieldError('optionalFee')}>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  className={inputClassName}
                  value={optionalFee}
                  disabled={locked}
                  onChange={(event) => setOptionalFee(event.target.value)}
                  placeholder="e.g. 150"
                />
              </Field>
            </div>
          ) : null}
          <div className="mt-4">
            <Field label="Refundable deposit (optional, BDT)" error={fieldError('depositAmount')}>
              <input
                type="number"
                min="0"
                step="0.01"
                className={inputClassName}
                value={depositAmount}
                disabled={locked}
                onChange={(event) => setDepositAmount(event.target.value)}
                placeholder="e.g. 1000 — settled directly with the borrower, BorrowBox never holds money"
              />
            </Field>
          </div>
        </fieldset>
        <details className="rounded-lg border border-slate-200 p-4">
          <summary className="cursor-pointer text-sm font-medium text-cyan-800">
            More details (optional) — brand, model, accessories
          </summary>
          <div className="mt-4 space-y-5">
            <div className="grid gap-5 sm:grid-cols-2">
              <Field label="Brand (optional)">
                <input
                  type="text"
                  className={inputClassName}
                  value={brand}
                  onChange={(event) => setBrand(event.target.value)}
                  placeholder="e.g. Bosch"
                />
              </Field>
              <Field label="Model (optional)">
                <input
                  type="text"
                  className={inputClassName}
                  value={model}
                  onChange={(event) => setModel(event.target.value)}
                  placeholder="e.g. GSR 120-LI"
                />
              </Field>
            </div>
            <Field
              label="Replacement value in BDT (optional, private — never shown publicly)"
              error={fieldError('replacementValue')}
            >
              <input
                type="number"
                min="0"
                step="0.01"
                className={inputClassName}
                value={replacementValue}
                onChange={(event) => setReplacementValue(event.target.value)}
                placeholder="e.g. 12000"
              />
            </Field>
            <Field
              label="Included accessories (optional)"
              error={fieldError('includedAccessories')}
            >
              <textarea
                rows={2}
                className={inputClassName}
                value={includedAccessories}
                disabled={locked}
                onChange={(event) => setIncludedAccessories(event.target.value)}
                placeholder="e.g. Two batteries, charger, carry case"
              />
            </Field>
          </div>
        </details>
        <Field
          label="Pickup area (approximate — never an exact address)"
          error={fieldError('pickupArea')}
        >
          <input
            type="text"
            className={inputClassName}
            value={pickupArea}
            disabled={locked}
            onChange={(event) => setPickupArea(event.target.value)}
            placeholder="e.g. Dhanmondi, Dhaka"
          />
        </Field>
        <Field label="Pickup rules (optional)" error={fieldError('rules')}>
          <textarea
            rows={3}
            className={inputClassName}
            value={rules}
            disabled={locked}
            onChange={(event) => setRules(event.target.value)}
            placeholder="e.g. Return by 6pm, in the same condition."
          />
        </Field>
        {!isEdit ? (
          <div>
            <label
              htmlFor="new-listing-photos"
              className="block text-sm font-medium text-slate-700"
            >
              Photos (optional, up to 8)
            </label>
            <input
              id="new-listing-photos"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              className="mt-1 block w-full text-sm text-slate-600"
              onChange={(event) => setSelectedFiles([...(event.target.files ?? [])].slice(0, 8))}
            />
            <p className="mt-1 text-xs text-slate-500">
              {selectedFiles.length > 0
                ? `${selectedFiles.length} photo${selectedFiles.length === 1 ? '' : 's'} selected. They upload when you publish.`
                : 'Items with photos get borrowed faster. JPEG, PNG or WebP, up to 5 MB each.'}
            </p>
          </div>
        ) : null}
        <SubmitButton busy={busy}>{isEdit ? 'Save listing' : 'Publish item'}</SubmitButton>
        {!isEdit ? (
          <p className="-mt-2 text-center text-xs text-slate-500">
            One click saves your item, uploads the photos and makes it live.
          </p>
        ) : null}
      </form>

      {isEdit && listing !== null ? (
        <>
          <section
            aria-labelledby="photos-heading"
            className="mt-8 rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
          >
            <h2 id="photos-heading" className="text-lg font-semibold">
              Photos
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              JPEG, PNG or WebP, up to 5 MB each, {images.length} of 8 used. Photos are resized and
              stripped of location data before they are stored.
            </p>
            {images.length > 0 ? (
              <ul className="mt-4 grid grid-cols-3 gap-3 sm:grid-cols-4">
                {images.map((image) => (
                  <li key={image.id} className="relative">
                    <SafeImage
                      src={listingImageSrc(image.url)}
                      fallbackLabel={listing.title}
                      alt={image.altText ?? listing.title}
                      className="aspect-square w-full rounded-lg object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => void onDeleteImage(image.id)}
                      aria-label={`Remove photo ${image.altText ?? ''}`}
                      className="absolute right-1 top-1 rounded bg-white/90 px-2 py-1 text-xs font-medium text-red-700 shadow hover:bg-white"
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            <div className="mt-4 space-y-3">
              <label htmlFor="listing-photos" className="block text-sm font-medium text-slate-700">
                Add photos
              </label>
              <input
                id="listing-photos"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                className="block w-full text-sm text-slate-600"
                onChange={(event) => setSelectedFiles([...(event.target.files ?? [])])}
              />
              {selectedFiles.length > 0 ? (
                <div>
                  <ul className="flex flex-wrap gap-2">
                    {selectedFiles.map((file, index) => (
                      <li
                        key={`${file.name}-${index}`}
                        className="rounded-lg border border-slate-200 px-2 py-1 text-xs text-slate-700"
                      >
                        {file.name}
                      </li>
                    ))}
                  </ul>
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => void onUpload()}
                    className="mt-3 rounded-lg bg-cyan-700 px-4 py-2 text-sm font-semibold text-white hover:bg-cyan-800 disabled:opacity-60"
                  >
                    {uploading
                      ? 'Uploading…'
                      : `Upload ${selectedFiles.length} photo${selectedFiles.length === 1 ? '' : 's'}`}
                  </button>
                </div>
              ) : null}
              {uploadError !== null ? (
                <div className="mt-2">
                  <Alert kind="error">{uploadError}</Alert>
                </div>
              ) : null}
            </div>
          </section>

          <section
            aria-labelledby="availability-heading"
            className="mt-8 rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
          >
            <h2 id="availability-heading" className="text-lg font-semibold">
              Blocked dates
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Dates when the item is not available. Confirmed bookings already block their dates
              automatically.
            </p>
            {blocks.map((block) => (
              <div
                key={block.key}
                className="mt-4 grid gap-3 rounded-lg border border-slate-200 p-3 sm:grid-cols-3"
              >
                <Field label="From">
                  <input
                    type="datetime-local"
                    className={inputClassName}
                    value={block.startAt}
                    onChange={(event) =>
                      setBlocks((current) =>
                        current.map((b) =>
                          b.key === block.key ? { ...b, startAt: event.target.value } : b,
                        ),
                      )
                    }
                  />
                </Field>
                <Field label="To">
                  <input
                    type="datetime-local"
                    className={inputClassName}
                    value={block.endAt}
                    onChange={(event) =>
                      setBlocks((current) =>
                        current.map((b) =>
                          b.key === block.key ? { ...b, endAt: event.target.value } : b,
                        ),
                      )
                    }
                  />
                </Field>
                <Field label="Reason (optional)">
                  <input
                    type="text"
                    className={inputClassName}
                    value={block.reason}
                    onChange={(event) =>
                      setBlocks((current) =>
                        current.map((b) =>
                          b.key === block.key ? { ...b, reason: event.target.value } : b,
                        ),
                      )
                    }
                    placeholder="e.g. On holiday"
                  />
                </Field>
                <button
                  type="button"
                  onClick={() => setBlocks((current) => current.filter((b) => b.key !== block.key))}
                  className="text-left text-sm font-medium text-red-700 hover:underline sm:col-span-3"
                >
                  Remove this block
                </button>
              </div>
            ))}
            <div className="mt-4 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() =>
                  setBlocks((current) => [
                    ...current,
                    {
                      key: `new-${Date.now()}-${current.length}`,
                      startAt: '',
                      endAt: '',
                      reason: '',
                    },
                  ])
                }
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
              >
                Add blocked dates
              </button>
              <button
                type="button"
                disabled={savingBlocks}
                onClick={() => void onSaveBlocks()}
                className="rounded-lg bg-cyan-700 px-3 py-2 text-sm font-semibold text-white hover:bg-cyan-800 disabled:opacity-60"
              >
                {savingBlocks ? 'Saving…' : 'Save availability'}
              </button>
            </div>
            {blocksError !== null ? (
              <div className="mt-3">
                <Alert kind="error">{blocksError}</Alert>
              </div>
            ) : null}
            {blocksNotice !== null ? (
              <div className="mt-3">
                <Alert kind="success">{blocksNotice}</Alert>
              </div>
            ) : null}
          </section>

          <section
            aria-labelledby="status-heading"
            className="mt-8 rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
          >
            <h2 id="status-heading" className="text-lg font-semibold">
              Status
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Current status: <strong>{listing.status}</strong>
              {listing.publishedAt !== null
                ? ` · published ${new Date(listing.publishedAt).toLocaleDateString()}`
                : ''}
            </p>
            <div className="mt-4 flex flex-wrap gap-3">
              {listing.status === 'DRAFT' || listing.status === 'PAUSED' ? (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void onStatusAction('publish')}
                  className="rounded-lg bg-cyan-700 px-4 py-2 text-sm font-semibold text-white hover:bg-cyan-800 disabled:opacity-60"
                >
                  Publish
                </button>
              ) : null}
              {listing.status === 'PUBLISHED' ? (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void onStatusAction('pause')}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-60"
                >
                  Pause
                </button>
              ) : null}
              {listing.status !== 'ARCHIVED' ? (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void onStatusAction('archive')}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-60"
                >
                  Archive
                </button>
              ) : null}
              <Link
                to={`/listings/${listing.slug}`}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
              >
                View public page
              </Link>
              {confirmDelete ? (
                <span role="group" aria-label="Delete this listing?" className="flex gap-2">
                  <button
                    type="button"
                    ref={confirmDeleteButtonRef}
                    disabled={actionBusy}
                    onClick={() => void onDelete()}
                    className="rounded-lg border border-red-300 px-4 py-2 text-sm font-medium text-red-700 hover:bg-red-50 focus:outline-2 focus:outline-offset-2 focus:outline-red-700 disabled:opacity-60"
                  >
                    Confirm delete?
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 focus:outline-2 focus:outline-offset-2 focus:outline-cyan-700"
                  >
                    Cancel
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  ref={deleteButtonRef}
                  onClick={() => setConfirmDelete(true)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 focus:outline-2 focus:outline-offset-2 focus:outline-cyan-700"
                >
                  Delete
                </button>
              )}
            </div>
            <p className="mt-3 text-sm text-slate-500">
              Deleting is refused while an active booking exists — archive the listing instead so
              the booking history is kept.
            </p>
          </section>
        </>
      ) : null}
    </div>
  );
}
