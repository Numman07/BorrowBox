/**
 * BorrowBox API client (Phase 3 — authentication and profiles).
 *
 * - Every request sends cookies (`credentials: 'include'`) because
 *   the session lives in an HttpOnly cookie.
 * - Every mutation sends the CSRF token: the `borrowbox_csrf`
 *   cookie value in the `X-CSRF-Token` header. Cookies are scoped
 *   by host, not by port, so the frontend (localhost:5173) can
 *   read the API's (localhost:3000) CSRF cookie from document.cookie.
 * - Failures throw ApiError with the blueprint's shape
 *   ({ statusCode, code, message, details?, requestId }).
 */

export const API_BASE_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:3000';

export interface FieldError {
  field: string;
  message: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: FieldError[];

  constructor(status: number, code: string, message: string, details: FieldError[] = []) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }

  fieldMessage(field: string): string | undefined {
    return this.details.find((d) => d.field === field)?.message;
  }
}

export interface PrivateUser {
  id: string;
  displayName: string;
  email: string;
  emailVerified: boolean;
  idVerified: boolean;
  role: string;
  status: string;
  createdAt: string;
  profile: {
    bio: string | null;
    approximateArea: string | null;
    preferredContact: string;
    timezone: string;
    avatarUrl: string | null;
  };
}

export interface PublicUser {
  id: string;
  displayName: string;
  bio: string | null;
  approximateArea: string | null;
  avatarUrl: string | null;
  memberSince: string;
  idVerified: boolean;
}

function readCookie(name: string): string | undefined {
  const prefix = `${name}=`;
  for (const part of document.cookie.split(';')) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) return trimmed.slice(prefix.length);
  }
  return undefined;
}

/** Make sure a CSRF cookie exists (the API sets one on any
 * unauthenticated request). The health endpoint is a cheap GET
 * that triggers the middleware. */
async function ensureCsrfCookie(): Promise<void> {
  if (readCookie('borrowbox_csrf') !== undefined) return;
  await fetch(`${API_BASE_URL}/api/v1/health/live`, { credentials: 'include' }).catch(
    () => undefined,
  );
}

interface ApiResponse<T> {
  status: number;
  body: T;
}

async function apiFetch<T>(
  path: string,
  options: RequestInit & { csrf?: boolean } = {},
): Promise<ApiResponse<T>> {
  const { csrf, ...init } = options;
  if (csrf === true) {
    await ensureCsrfCookie();
    const token = readCookie('borrowbox_csrf');
    init.headers = { ...(init.headers ?? {}), ...(token ? { 'X-CSRF-Token': token } : {}) };
  }
  const res = await fetch(`${API_BASE_URL}${path}`, { credentials: 'include', ...init });
  const text = await res.text();
  const body = text === '' ? null : (JSON.parse(text) as T & Record<string, unknown>);
  if (!res.ok) {
    const errorBody = (body ?? {}) as Record<string, unknown>;
    const details = Array.isArray(errorBody.details) ? (errorBody.details as FieldError[]) : [];
    throw new ApiError(
      res.status,
      typeof errorBody.code === 'string' ? errorBody.code : 'ERROR',
      typeof errorBody.message === 'string' ? errorBody.message : 'Request failed.',
      details,
    );
  }
  return { status: res.status, body: body as T };
}

function json<T>(
  path: string,
  method: string,
  data: unknown,
  csrf = true,
  extraHeaders: Record<string, string> = {},
): Promise<T> {
  return apiFetch<T>(path, {
    method,
    csrf,
    headers: { 'Content-Type': 'application/json', ...extraHeaders },
    body: JSON.stringify(data),
  }).then((r) => r.body);
}

// One key per user intent: retries of the same payload reuse
// it; a genuinely new operation gets a fresh key. Cleared on
// success so repeating the action later is a new intent.
const idempotencyKeys = new Map<string, string>();

function idempotencyHeader(intent: string): Record<string, string> {
  let key = idempotencyKeys.get(intent);
  if (key === undefined) {
    key = crypto.randomUUID();
    idempotencyKeys.set(intent, key);
  }
  return { 'Idempotency-Key': key };
}

function clearIdempotencyKey(intent: string): void {
  idempotencyKeys.delete(intent);
}

export const authApi = {
  register(data: {
    displayName: string;
    email: string;
    password: string;
    acceptTerms: boolean;
  }): Promise<{ user: PrivateUser }> {
    return json('/api/v1/auth/register', 'POST', data);
  },
  login(data: { email: string; password: string }): Promise<{ user: PrivateUser }> {
    return json('/api/v1/auth/login', 'POST', data);
  },
  logout(): Promise<{ message: string }> {
    return json('/api/v1/auth/logout', 'POST', {});
  },
  refresh(): Promise<{ user: PrivateUser }> {
    return json('/api/v1/auth/refresh', 'POST', {});
  },
  forgotPassword(data: { email: string }): Promise<{ message: string }> {
    return json('/api/v1/auth/forgot-password', 'POST', data);
  },
  resetPassword(data: { token: string; newPassword: string }): Promise<{ message: string }> {
    return json('/api/v1/auth/reset-password', 'POST', data);
  },
  verifyEmail(data: { token: string }): Promise<{ message: string }> {
    return json('/api/v1/auth/verify-email', 'POST', data);
  },
  resendVerification(): Promise<{ message: string }> {
    return json('/api/v1/auth/resend-verification', 'POST', {});
  },
};

export const usersApi = {
  getMe(): Promise<PrivateUser> {
    return apiFetch<PrivateUser>('/api/v1/users/me').then((r) => r.body);
  },
  updateProfile(data: {
    displayName?: string;
    bio?: string;
    approximateArea?: string;
    preferredContact?: string;
    timezone?: string;
  }): Promise<PrivateUser> {
    return json('/api/v1/users/me', 'PATCH', data);
  },
  changePassword(data: { currentPassword: string; newPassword: string }): Promise<{
    user: PrivateUser;
  }> {
    return json('/api/v1/users/me/password', 'PATCH', data);
  },
  requestDeletion(data: { password: string; reason?: string }): Promise<{ message: string }> {
    return json('/api/v1/users/me', 'DELETE', data);
  },
  getPublic(id: string): Promise<PublicUser> {
    return apiFetch<PublicUser>(`/api/v1/users/${encodeURIComponent(id)}/public`).then(
      (r) => r.body,
    );
  },
  listPublicListings(id: string): Promise<PaginatedListings> {
    return apiFetch<PaginatedListings>(
      `/api/v1/users/${encodeURIComponent(id)}/listings?limit=50`,
    ).then((r) => r.body);
  },
  listBlocks(): Promise<{ items: { id: string; displayName: string; blockedAt: string }[] }> {
    return apiFetch<{ items: { id: string; displayName: string; blockedAt: string }[] }>(
      '/api/v1/users/me/blocks',
    ).then((r) => r.body);
  },
  block(id: string): Promise<{ userId: string; blocked: boolean }> {
    return json(`/api/v1/users/${encodeURIComponent(id)}/block`, 'POST', {});
  },
  unblock(id: string): Promise<{ userId: string; blocked: boolean }> {
    return json(`/api/v1/users/${encodeURIComponent(id)}/block`, 'DELETE', {});
  },
  async uploadAvatar(file: File): Promise<{ avatarUrl: string }> {
    await ensureCsrfCookie();
    const token = readCookie('borrowbox_csrf');
    const form = new FormData();
    form.append('avatar', file);
    const res = await fetch(`${API_BASE_URL}/api/v1/users/me/avatar`, {
      method: 'POST',
      credentials: 'include',
      headers: token ? { 'X-CSRF-Token': token } : {},
      body: form,
    });
    const text = await res.text();
    const body: unknown = text === '' ? null : (JSON.parse(text) as unknown);
    if (!res.ok) {
      const errorBody = (body ?? {}) as Record<string, unknown>;
      throw new ApiError(
        res.status,
        typeof errorBody.code === 'string' ? errorBody.code : 'ERROR',
        typeof errorBody.message === 'string' ? errorBody.message : 'Upload failed.',
        Array.isArray(errorBody.details) ? (errorBody.details as FieldError[]) : [],
      );
    }
    return body as { avatarUrl: string };
  },
};

export type IdentityStatus = 'NOT_SUBMITTED' | 'PENDING' | 'APPROVED' | 'REJECTED';

export interface MyIdentityStatus {
  status: IdentityStatus;
  submittedAt: string | null;
  reviewedAt: string | null;
  rejectionReason: string | null;
}

export interface AdminIdentityItem {
  id: string;
  userId: string;
  displayName: string;
  email: string;
  status: string;
  hasBackPhoto: boolean;
  submittedAt: string;
  reviewedAt: string | null;
  rejectionReason: string | null;
}

export const identityApi = {
  getMine(): Promise<MyIdentityStatus> {
    return apiFetch<MyIdentityStatus>('/api/v1/users/me/identity').then((r) => r.body);
  },
  async submit(front: File, back: File | null): Promise<MyIdentityStatus> {
    await ensureCsrfCookie();
    const token = readCookie('borrowbox_csrf');
    const form = new FormData();
    form.append('front', front);
    if (back !== null) form.append('back', back);
    const res = await fetch(`${API_BASE_URL}/api/v1/users/me/identity`, {
      method: 'POST',
      credentials: 'include',
      headers: token ? { 'X-CSRF-Token': token } : {},
      body: form,
    });
    const text = await res.text();
    const body: unknown = text === '' ? null : (JSON.parse(text) as unknown);
    if (!res.ok) {
      const errorBody = (body ?? {}) as Record<string, unknown>;
      throw new ApiError(
        res.status,
        typeof errorBody.code === 'string' ? errorBody.code : 'ERROR',
        typeof errorBody.message === 'string' ? errorBody.message : 'Upload failed.',
        Array.isArray(errorBody.details) ? (errorBody.details as FieldError[]) : [],
      );
    }
    return body as MyIdentityStatus;
  },
  listForAdmin(params: {
    status?: string;
    search?: string;
    page?: number;
  }): Promise<{ items: AdminIdentityItem[]; page: number; limit: number; total: number }> {
    return apiFetch<{ items: AdminIdentityItem[]; page: number; limit: number; total: number }>(
      `/api/v1/admin/identity-verifications${buildQuery(params)}`,
    ).then((r) => r.body);
  },
  approve(id: string): Promise<{ id: string; status: string }> {
    return json(
      `/api/v1/admin/identity-verifications/${encodeURIComponent(id)}/approve`,
      'PATCH',
      {},
    );
  },
  reject(id: string, reason: string): Promise<{ id: string; status: string }> {
    return json(`/api/v1/admin/identity-verifications/${encodeURIComponent(id)}/reject`, 'PATCH', {
      reason,
    });
  },
  imageUrl(id: string, side: 'front' | 'back'): string {
    return `${API_BASE_URL}/api/v1/admin/identity-verifications/${encodeURIComponent(id)}/image/${side}`;
  },
};

export interface Category {
  id: string;
  name: string;
  slug: string;
  parentId: string | null;
}

export interface ListingImage {
  id: string;
  url: string;
  altText: string | null;
  sortOrder: number;
}

export interface ListingOwner {
  id: string;
  displayName: string;
  approximateArea: string | null;
  avatarUrl: string | null;
  idVerified: boolean;
}

export interface Listing {
  id: string;
  slug: string;
  title: string;
  description: string;
  condition: string;
  lendingMode: string;
  optionalFee: string | null;
  depositAmount: string | null;
  feeCurrency: string;
  brand: string | null;
  model: string | null;
  includedAccessories: string | null;
  pickupArea: string;
  rules: string | null;
  status: string;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  category: Category;
  owner: ListingOwner;
  images: ListingImage[];
  replacementValue?: string | null;
  bookingTermsLocked?: boolean;
  pendingRequestCount?: number;
}

export interface PaginatedListings {
  items: Listing[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface AvailabilityBlock {
  id?: string;
  startAt: string;
  endAt: string;
  reason?: string | null;
}

export interface Availability {
  blocks: AvailabilityBlock[];
  bookedRanges: Array<{ startAt: string; endAt: string }>;
}

export interface CreateListingInput {
  title: string;
  description: string;
  categoryId: string;
  condition: string;
  lendingMode?: string;
  optionalFee?: number;
  depositAmount?: number;
  feeCurrency?: string;
  brand?: string;
  model?: string;
  replacementValue?: number;
  includedAccessories?: string;
  pickupArea: string;
  rules?: string;
}

export type UpdateListingInput = Partial<CreateListingInput>;

/** An API-relative image URL as an absolute URL for <img>. */
export function listingImageSrc(url: string): string {
  return `${API_BASE_URL}${url}`;
}

function buildQuery(params: Record<string, string | number | boolean | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') query.set(key, String(value));
  }
  const text = query.toString();
  return text === '' ? '' : `?${text}`;
}

export const listingsApi = {
  listCategories(): Promise<{ categories: Category[] }> {
    return apiFetch<{ categories: Category[] }>('/api/v1/categories').then((r) => r.body);
  },
  search(params: Record<string, string | number | undefined>): Promise<PaginatedListings> {
    return apiFetch<PaginatedListings>(`/api/v1/listings${buildQuery(params)}`).then((r) => r.body);
  },
  getBySlug(slug: string): Promise<Listing> {
    return apiFetch<Listing>(`/api/v1/listings/${encodeURIComponent(slug)}`).then((r) => r.body);
  },
  getMine(params: Record<string, string | number | undefined>): Promise<PaginatedListings> {
    return apiFetch<PaginatedListings>(`/api/v1/listings/mine${buildQuery(params)}`).then(
      (r) => r.body,
    );
  },
  create(data: CreateListingInput): Promise<Listing> {
    return json('/api/v1/listings', 'POST', data);
  },
  update(id: string, data: UpdateListingInput): Promise<Listing> {
    return json(`/api/v1/listings/${encodeURIComponent(id)}`, 'PATCH', data);
  },
  publish(id: string): Promise<Listing> {
    return json(`/api/v1/listings/${encodeURIComponent(id)}/publish`, 'POST', {});
  },
  pause(id: string): Promise<Listing> {
    return json(`/api/v1/listings/${encodeURIComponent(id)}/pause`, 'POST', {});
  },
  archive(id: string): Promise<Listing> {
    return json(`/api/v1/listings/${encodeURIComponent(id)}/archive`, 'POST', {});
  },
  remove(id: string): Promise<{ message: string }> {
    return json(`/api/v1/listings/${encodeURIComponent(id)}`, 'DELETE', {});
  },
  getAvailability(id: string): Promise<Availability> {
    return apiFetch<Availability>(`/api/v1/listings/${encodeURIComponent(id)}/availability`).then(
      (r) => r.body,
    );
  },
  replaceBlocks(
    id: string,
    blocks: Array<{ startAt: string; endAt: string; reason?: string }>,
  ): Promise<{ blocks: AvailabilityBlock[] }> {
    return json(`/api/v1/listings/${encodeURIComponent(id)}/availability-blocks`, 'PUT', {
      blocks,
    });
  },
  async uploadImage(id: string, file: File, altText?: string): Promise<ListingImage> {
    await ensureCsrfCookie();
    const token = readCookie('borrowbox_csrf');
    const form = new FormData();
    form.append('image', file);
    if (altText !== undefined && altText !== '') form.append('altText', altText);
    const res = await fetch(`${API_BASE_URL}/api/v1/listings/${encodeURIComponent(id)}/images`, {
      method: 'POST',
      credentials: 'include',
      headers: token ? { 'X-CSRF-Token': token } : {},
      body: form,
    });
    const text = await res.text();
    const body: unknown = text === '' ? null : (JSON.parse(text) as unknown);
    if (!res.ok) {
      const errorBody = (body ?? {}) as Record<string, unknown>;
      throw new ApiError(
        res.status,
        typeof errorBody.code === 'string' ? errorBody.code : 'ERROR',
        typeof errorBody.message === 'string' ? errorBody.message : 'Upload failed.',
        Array.isArray(errorBody.details) ? (errorBody.details as FieldError[]) : [],
      );
    }
    return body as ListingImage;
  },
  deleteImage(id: string, imageId: string): Promise<{ message: string }> {
    return json(
      `/api/v1/listings/${encodeURIComponent(id)}/images/${encodeURIComponent(imageId)}`,
      'DELETE',
      {},
    );
  },
};

export interface BookingParticipant {
  id: string;
  displayName: string;
  approximateArea: string | null;
  avatarUrl: string | null;
  idVerified: boolean;
}

export interface BookingEvent {
  id: string;
  eventType: string;
  fromStatus: string | null;
  toStatus: string | null;
  actor: { id: string; displayName: string } | null;
  note: string | null;
  createdAt: string;
}

export interface BookingHandover {
  ownerConfirmedAt: string | null;
  borrowerConfirmedAt: string | null;
  conditionNotes: string | null;
}

export interface BookingReturnRecord {
  borrowerRequestedAt: string | null;
  ownerConfirmedAt: string | null;
  conditionNotes: string | null;
}

export interface BookingDispute {
  id: string;
  reason: string;
  description: string | null;
  status: string;
  resolution: string | null;
  openedBy: { id: string; displayName: string };
  resolvedBy: { id: string; displayName: string } | null;
  resolvedAt: string | null;
  createdAt: string;
}

export interface BookingEvidence {
  id: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
  url: string;
}

export interface Booking {
  id: string;
  version: number;
  listing: {
    id: string;
    slug: string;
    title: string;
    includedAccessories: string | null;
    images: ListingImage[];
  };
  owner: BookingParticipant;
  borrower: BookingParticipant;
  startAt: string;
  endAt: string;
  status: string;
  requestMessage: string | null;
  approvedAt: string | null;
  cancelledAt: string | null;
  completedAt: string | null;
  returnedAt: string | null;
  agreement?: {
    listingTitle: string;
    lendingMode: string;
    optionalFee: string | null;
    feeCurrency: string;
    depositAmount: string | null;
    pickupArea: string;
    rules: string | null;
    includedAccessories: string | null;
  } | null;
  agreementCapturedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  events?: BookingEvent[];
  handover?: BookingHandover | null;
  returnRecord?: BookingReturnRecord | null;
  disputes?: BookingDispute[];
  evidence?: BookingEvidence[];
}

export interface PaginatedBookings {
  items: Booking[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export const bookingsApi = {
  request(
    listingId: string,
    data: {
      startAt: string;
      endAt: string;
      acceptPickupRules: boolean;
      requestMessage?: string;
    },
  ): Promise<Booking> {
    return json<Booking>(
      `/api/v1/listings/${encodeURIComponent(listingId)}/bookings`,
      'POST',
      data,
      true,
      idempotencyHeader(`booking:${listingId}:${JSON.stringify(data)}`),
    ).then((booking) => {
      clearIdempotencyKey(`booking:${listingId}:${JSON.stringify(data)}`);
      return booking;
    });
  },
  list(params: Record<string, string | number | undefined>): Promise<PaginatedBookings> {
    return apiFetch<PaginatedBookings>(`/api/v1/bookings${buildQuery(params)}`).then((r) => r.body);
  },
  get(id: string): Promise<Booking> {
    return apiFetch<Booking>(`/api/v1/bookings/${encodeURIComponent(id)}`).then((r) => r.body);
  },
  approve(id: string, expectedVersion: number): Promise<Booking> {
    return json(`/api/v1/bookings/${encodeURIComponent(id)}/approve`, 'POST', { expectedVersion });
  },
  reject(id: string, expectedVersion: number, reason?: string): Promise<Booking> {
    return json(`/api/v1/bookings/${encodeURIComponent(id)}/reject`, 'POST', {
      reason,
      expectedVersion,
    });
  },
  cancel(id: string, expectedVersion: number, reason?: string): Promise<Booking> {
    return json(`/api/v1/bookings/${encodeURIComponent(id)}/cancel`, 'POST', {
      reason,
      expectedVersion,
    });
  },
  readyForPickup(id: string, conditionNotes?: string): Promise<Booking> {
    return json(`/api/v1/bookings/${encodeURIComponent(id)}/ready-for-pickup`, 'POST', {
      conditionNotes,
    });
  },
  confirmPickup(id: string, note?: string): Promise<Booking> {
    return json(`/api/v1/bookings/${encodeURIComponent(id)}/confirm-pickup`, 'POST', { note });
  },
  requestReturn(id: string, conditionNotes?: string): Promise<Booking> {
    return json(`/api/v1/bookings/${encodeURIComponent(id)}/request-return`, 'POST', {
      conditionNotes,
    });
  },
  confirmReturn(id: string, note?: string): Promise<Booking> {
    return json(`/api/v1/bookings/${encodeURIComponent(id)}/confirm-return`, 'POST', { note });
  },
  openDispute(id: string, reason: string, description?: string): Promise<Booking> {
    return json(`/api/v1/bookings/${encodeURIComponent(id)}/disputes`, 'POST', {
      reason,
      description,
    });
  },
  async uploadEvidence(id: string, file: File): Promise<BookingEvidence> {
    await ensureCsrfCookie();
    const token = readCookie('borrowbox_csrf');
    const form = new FormData();
    form.append('image', file);
    const res = await fetch(`${API_BASE_URL}/api/v1/bookings/${encodeURIComponent(id)}/evidence`, {
      method: 'POST',
      credentials: 'include',
      headers: token ? { 'X-CSRF-Token': token } : {},
      body: form,
    });
    const text = await res.text();
    const body: unknown = text === '' ? null : (JSON.parse(text) as unknown);
    if (!res.ok) {
      const errorBody = (body ?? {}) as Record<string, unknown>;
      throw new ApiError(
        res.status,
        typeof errorBody.code === 'string' ? errorBody.code : 'ERROR',
        typeof errorBody.message === 'string' ? errorBody.message : 'Upload failed.',
        Array.isArray(errorBody.details) ? (errorBody.details as FieldError[]) : [],
      );
    }
    return body as BookingEvidence;
  },
};

export interface Message {
  id: string;
  conversationId: string;
  senderId: string;
  senderDisplayName: string;
  body: string;
  readAt: string | null;
  createdAt: string;
}

export interface Conversation {
  conversationId: string | null;
  messages: Message[];
  hasMore: boolean;
  oldestId: string | null;
  newestId: string | null;
}

export const messagesApi = {
  get(
    bookingId: string,
    params?: { limit?: number; before?: string; after?: string },
  ): Promise<Conversation> {
    return apiFetch<Conversation>(
      `/api/v1/bookings/${encodeURIComponent(bookingId)}/messages${buildQuery(params ?? {})}`,
    ).then((r) => r.body);
  },
  send(bookingId: string, body: string): Promise<Message> {
    return json<Message>(
      `/api/v1/bookings/${encodeURIComponent(bookingId)}/messages`,
      'POST',
      { body },
      true,
      idempotencyHeader(`message:${bookingId}:${body}`),
    ).then((message) => {
      clearIdempotencyKey(`message:${bookingId}:${body}`);
      return message;
    });
  },
  markRead(bookingId: string): Promise<{ marked: number }> {
    return json(`/api/v1/bookings/${encodeURIComponent(bookingId)}/messages/read`, 'POST', {});
  },
};

export type NotificationType =
  | 'BOOKING_REQUESTED'
  | 'BOOKING_APPROVED'
  | 'BOOKING_REJECTED'
  | 'PICKUP_REMINDER'
  | 'RETURN_REQUESTED'
  | 'BOOKING_COMPLETED'
  | 'DISPUTE_UPDATED'
  | 'ACCOUNT_WARNING'
  | 'REPORT_UPDATED';

export interface NotificationItem {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  targetType: string;
  targetId: string;
  readAt: string | null;
  createdAt: string;
}

export interface PaginatedNotifications {
  notifications: NotificationItem[];
  unreadCount: number;
  total: number;
  page: number;
  limit: number;
}

export const notificationsApi = {
  list(
    params: Record<string, string | number | boolean | undefined>,
  ): Promise<PaginatedNotifications> {
    return apiFetch<PaginatedNotifications>(`/api/v1/notifications${buildQuery(params)}`).then(
      (r) => r.body,
    );
  },
  markRead(id: string): Promise<NotificationItem> {
    return json(`/api/v1/notifications/${encodeURIComponent(id)}/read`, 'POST', {});
  },
  markAllRead(): Promise<{ marked: number }> {
    return json('/api/v1/notifications/read-all', 'POST', {});
  },
};

export interface Review {
  id: string;
  bookingId: string;
  reviewerId: string;
  reviewerDisplayName: string;
  revieweeId: string;
  rating: number;
  comment: string | null;
  status: string;
  createdAt: string;
}

export interface PublicReviews {
  userId: string;
  reviews: Review[];
  reviewCount: number;
  averageRating: number | null;
}

export const reviewsApi = {
  submit(bookingId: string, rating: number, comment?: string): Promise<Review> {
    return json(`/api/v1/bookings/${encodeURIComponent(bookingId)}/reviews`, 'POST', {
      rating,
      ...(comment !== undefined ? { comment } : {}),
    });
  },
  listForUser(userId: string): Promise<PublicReviews> {
    return apiFetch<PublicReviews>(`/api/v1/users/${encodeURIComponent(userId)}/reviews`).then(
      (r) => r.body,
    );
  },
};

export interface SavedFlag {
  saved: boolean;
  listingId: string;
}

/** Saved items (blueprint §7.2): the user's private bookmarks. */
export const savedApi = {
  list(params: Record<string, string | number | undefined>): Promise<PaginatedListings> {
    return apiFetch<PaginatedListings>(`/api/v1/saved${buildQuery(params)}`).then((r) => r.body);
  },
  isSaved(listingId: string): Promise<SavedFlag> {
    return apiFetch<SavedFlag>(`/api/v1/saved/${encodeURIComponent(listingId)}`).then(
      (r) => r.body,
    );
  },
  save(listingId: string): Promise<SavedFlag> {
    return json(`/api/v1/saved/${encodeURIComponent(listingId)}`, 'POST', {});
  },
  unsave(listingId: string): Promise<SavedFlag> {
    return json(`/api/v1/saved/${encodeURIComponent(listingId)}`, 'DELETE', {});
  },
  /** All saved listing ids for the logged-in user (pages of 50). */
  async listIds(): Promise<Set<string>> {
    const ids = new Set<string>();
    let page = 1;
    for (;;) {
      const res = await this.list({ page, limit: 50 });
      for (const item of res.items) ids.add(item.id);
      if (page >= res.totalPages) return ids;
      page += 1;
    }
  },
};

export const REPORT_REASONS = [
  { value: 'SCAM_SUSPICION', label: 'Possible scam' },
  { value: 'UNSAFE_ITEM', label: 'Unsafe item' },
  { value: 'INACCURATE_LISTING', label: 'Inaccurate listing' },
  { value: 'HARASSMENT', label: 'Harassment' },
  { value: 'PROHIBITED_ITEM', label: 'Prohibited item' },
  { value: 'SUSPICIOUS_BEHAVIOUR', label: 'Suspicious behaviour' },
  { value: 'OTHER', label: 'Something else' },
] as const;

/** Reporting (blueprint §5.8): the user-facing report form. */
export const reportsApi = {
  create(input: {
    targetType: 'USER' | 'LISTING' | 'MESSAGE' | 'BOOKING' | 'REVIEW';
    targetId: string;
    reason: string;
    description: string;
  }): Promise<{ id: string; status: string }> {
    return json('/api/v1/reports', 'POST', input);
  },

  /**
   * Upload one evidence photo for an already-created report
   * (correction B). The report itself is never re-created:
   * a failed upload is retried on its own.
   */
  async uploadEvidence(reportId: string, file: File): Promise<{ id: string }> {
    await ensureCsrfCookie();
    const token = readCookie('borrowbox_csrf');
    const form = new FormData();
    form.append('image', file);
    const res = await fetch(
      `${API_BASE_URL}/api/v1/reports/${encodeURIComponent(reportId)}/evidence`,
      {
        method: 'POST',
        credentials: 'include',
        headers: token ? { 'X-CSRF-Token': token } : {},
        body: form,
      },
    );
    const text = await res.text();
    const body: unknown = text === '' ? null : (JSON.parse(text) as unknown);
    if (!res.ok) {
      const errorBody = (body ?? {}) as Record<string, unknown>;
      throw new ApiError(
        res.status,
        typeof errorBody.code === 'string' ? errorBody.code : 'ERROR',
        typeof errorBody.message === 'string' ? errorBody.message : 'Upload failed.',
        Array.isArray(errorBody.details) ? (errorBody.details as FieldError[]) : [],
      );
    }
    return body as { id: string };
  },
};

export interface AdminDashboard {
  users: { total: number; byStatus: Record<string, number>; moderators: number; admins: number };
  listings: { total: number; byStatus: Record<string, number> };
  bookings: { total: number; byStatus: Record<string, number> };
  reports: { open: number; inReview: number; total: number };
  disputes: { open: number; inReview: number; total: number };
  reviews: { pending: number; total: number };
  recentReports: {
    id: string;
    targetType: string;
    reason: string;
    status: string;
    createdAt: string;
  }[];
  recentDisputes: {
    id: string;
    bookingId: string;
    reason: string;
    status: string;
    createdAt: string;
  }[];
  analytics: {
    listingConversion: number | null;
    activationRate?: number | null;
    requestConversionRate?: number | null;
    listingViews?: number;
    bookingRequests?: number;
    approvalRate: number | null;
    completionRate: number | null;
    cancellationRate: number | null;
    disputeRate: number | null;
    repeatUsageRate: number | null;
    medianTimeToFirstResponseHours: number | null;
    medianSafetyResponseHours: number | null;
  };
}

export interface AdminReport {
  id: string;
  reporterId: string;
  reporterDisplayName: string;
  targetType: string;
  targetId: string;
  reason: string;
  description: string;
  status: string;
  assignedToId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminUser {
  id: string;
  email: string;
  displayName: string;
  role: string;
  status: string;
  createdAt: string;
}

export interface AdminListing {
  id: string;
  title: string;
  slug: string;
  status: string;
  ownerDisplayName: string;
  categoryName: string;
  createdAt: string;
}

export interface AdminDispute {
  id: string;
  bookingId: string;
  listingTitle: string;
  openedByDisplayName: string;
  reason: string;
  description: string | null;
  status: string;
  resolution: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

export interface AdminReview {
  id: string;
  bookingId: string;
  listingTitle: string;
  reviewerDisplayName: string;
  revieweeDisplayName: string;
  rating: number;
  comment: string | null;
  status: string;
  createdAt: string;
}

export interface AdminCategory {
  id: string;
  name: string;
  slug: string;
  listingCount: number;
}

export interface AdminAuditLog {
  id: string;
  actorId: string | null;
  actorDisplayName: string | null;
  action: string;
  targetType: string;
  targetId: string;
  metadataJson: unknown;
  createdAt: string;
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}

export interface AdminReportCase {
  id: string;
  reporterId: string;
  reporterDisplayName: string;
  targetType: string;
  targetId: string;
  targetSummary: string | null;
  reason: string;
  description: string;
  status: string;
  assignedToId: string | null;
  assigneeDisplayName: string | null;
  createdAt: string;
  updatedAt: string;
  evidence: {
    id: string;
    uploaderDisplayName: string;
    mimeType: string;
    sizeBytes: number;
    createdAt: string;
    url: string;
  }[];
}

export interface AdminDisputeCase {
  id: string;
  bookingId: string;
  listingTitle: string;
  ownerId: string;
  ownerDisplayName: string;
  borrowerId: string;
  borrowerDisplayName: string;
  reason: string;
  description: string | null;
  status: string;
  resolution: string | null;
  resolutionNote: string | null;
  openedByDisplayName: string;
  resolvedByDisplayName: string | null;
  resolvedAt: string | null;
  createdAt: string;
  booking: { id: string; status: string; startAt: string; endAt: string; createdAt: string };
  timeline: {
    id: string;
    eventType: string;
    fromStatus: string | null;
    toStatus: string | null;
    note: string | null;
    actorDisplayName: string | null;
    createdAt: string;
  }[];
  evidence: {
    id: string;
    uploaderDisplayName: string;
    mimeType: string;
    sizeBytes: number;
    createdAt: string;
    url: string;
  }[];
}

export const adminApi = {
  dashboard(): Promise<AdminDashboard> {
    return apiFetch<AdminDashboard>('/api/v1/admin/dashboard').then((r) => r.body);
  },
  getReportCase(id: string): Promise<AdminReportCase> {
    return apiFetch<AdminReportCase>(`/api/v1/admin/reports/${encodeURIComponent(id)}`).then(
      (r) => r.body,
    );
  },
  getDisputeCase(id: string): Promise<AdminDisputeCase> {
    return apiFetch<AdminDisputeCase>(`/api/v1/admin/disputes/${encodeURIComponent(id)}`).then(
      (r) => r.body,
    );
  },
  listReports(
    params: Record<string, string | number | undefined>,
  ): Promise<Paginated<AdminReport>> {
    return apiFetch<Paginated<AdminReport>>(`/api/v1/admin/reports${buildQuery(params)}`).then(
      (r) => r.body,
    );
  },
  updateReport(
    id: string,
    body: { status: string; assignedToId?: string | null; note?: string },
  ): Promise<{ id: string; status: string; assignedToId: string | null }> {
    return json(`/api/v1/admin/reports/${encodeURIComponent(id)}`, 'PATCH', body);
  },
  listUsers(params: Record<string, string | number | undefined>): Promise<Paginated<AdminUser>> {
    return apiFetch<Paginated<AdminUser>>(`/api/v1/admin/users${buildQuery(params)}`).then(
      (r) => r.body,
    );
  },
  updateUserStatus(
    id: string,
    status: string,
    reason: string,
  ): Promise<{ id: string; status: string }> {
    return json(`/api/v1/admin/users/${encodeURIComponent(id)}/status`, 'PATCH', {
      status,
      reason,
    });
  },
  updateUserRole(id: string, role: string, reason: string): Promise<{ id: string; role: string }> {
    return json(`/api/v1/admin/users/${encodeURIComponent(id)}/role`, 'PATCH', { role, reason });
  },
  warnUser(id: string, reason: string): Promise<{ id: string; warned: boolean }> {
    return json(`/api/v1/admin/users/${encodeURIComponent(id)}/warn`, 'POST', { reason });
  },
  listListings(
    params: Record<string, string | number | undefined>,
  ): Promise<Paginated<AdminListing>> {
    return apiFetch<Paginated<AdminListing>>(`/api/v1/admin/listings${buildQuery(params)}`).then(
      (r) => r.body,
    );
  },
  moderateListing(
    id: string,
    action: 'HIDE' | 'RESTORE' | 'REMOVE',
    reason: string,
  ): Promise<{ id: string; status: string }> {
    return json(`/api/v1/admin/listings/${encodeURIComponent(id)}/moderation`, 'PATCH', {
      action,
      reason,
    });
  },
  listDisputes(
    params: Record<string, string | number | undefined>,
  ): Promise<Paginated<AdminDispute>> {
    return apiFetch<Paginated<AdminDispute>>(`/api/v1/admin/disputes${buildQuery(params)}`).then(
      (r) => r.body,
    );
  },
  resolveDispute(
    id: string,
    resolution: string,
    resolutionNote: string,
    bookingOutcome: 'COMPLETED' | 'CANCELLED',
  ): Promise<{ id: string; status: string; resolution: string }> {
    return json(`/api/v1/admin/disputes/${encodeURIComponent(id)}`, 'PATCH', {
      resolution,
      bookingOutcome,
      resolutionNote,
    });
  },
  listPendingReviews(
    params: Record<string, string | number | undefined>,
  ): Promise<Paginated<AdminReview>> {
    return apiFetch<Paginated<AdminReview>>(`/api/v1/admin/reviews${buildQuery(params)}`).then(
      (r) => r.body,
    );
  },
  moderateReview(
    id: string,
    status: string,
    reason?: string,
  ): Promise<{ id: string; status: string }> {
    return json(`/api/v1/admin/reviews/${encodeURIComponent(id)}`, 'PATCH', {
      status,
      ...(reason !== undefined ? { reason } : {}),
    });
  },
  listCategories(): Promise<AdminCategory[]> {
    return apiFetch<AdminCategory[]>('/api/v1/admin/categories').then((r) => r.body);
  },
  createCategory(name: string, slug: string): Promise<AdminCategory> {
    return json('/api/v1/admin/categories', 'POST', { name, slug });
  },
  updateCategory(id: string, name: string): Promise<AdminCategory> {
    return json(`/api/v1/admin/categories/${encodeURIComponent(id)}`, 'PATCH', { name });
  },
  listAuditLogs(
    params: Record<string, string | number | undefined>,
  ): Promise<Paginated<AdminAuditLog>> {
    return apiFetch<Paginated<AdminAuditLog>>(`/api/v1/admin/audit-logs${buildQuery(params)}`).then(
      (r) => r.body,
    );
  },
};

export interface MfaStatus {
  configured: boolean;
  enrolled: boolean;
  confirmed: boolean;
  recoveryCodesRemaining: number;
}

export interface NotificationPreferences {
  emailEnabled: boolean;
  bookingEmails: boolean;
  messageEmails: boolean;
}

export const accountApi = {
  requestEmailChange(newEmail: string, password: string) {
    return json<{ pendingEmail: string; expiresAt: string }>(
      '/api/v1/users/me/email-change',
      'POST',
      { newEmail, password },
    );
  },
  emailChangeStatus() {
    return apiFetch<{ pendingEmail: string | null; expiresAt: string | null }>(
      '/api/v1/users/me/email-change',
    ).then((r) => r.body);
  },
  cancelEmailChange() {
    return json<{ cancelled: boolean }>('/api/v1/users/me/email-change', 'DELETE', {});
  },
  confirmEmailChange(token: string) {
    return json<{ message: string }>('/api/v1/auth/confirm-email-change', 'POST', { token });
  },
  mfaStatus() {
    return apiFetch<MfaStatus>('/api/v1/users/me/mfa').then((r) => r.body);
  },
  mfaEnroll(password: string) {
    return json<{ otpauthUri: string; secret: string }>('/api/v1/users/me/mfa/enroll', 'POST', {
      password,
    });
  },
  mfaConfirm(code: string) {
    return json<{ recoveryCodes: string[] }>('/api/v1/users/me/mfa/confirm', 'POST', { code });
  },
  mfaVerify(code: string) {
    return json<{ verified: boolean }>('/api/v1/users/me/mfa/verify', 'POST', { code });
  },
  mfaRecoveryCodes(password: string) {
    return json<{ recoveryCodes: string[] }>('/api/v1/users/me/mfa/recovery-codes', 'POST', {
      password,
    });
  },
  notificationPreferences() {
    return apiFetch<NotificationPreferences>('/api/v1/users/me/notification-preferences').then(
      (r) => r.body,
    );
  },
  updateNotificationPreferences(data: NotificationPreferences) {
    return json<NotificationPreferences>(
      '/api/v1/users/me/notification-preferences',
      'PATCH',
      data,
    );
  },
};

export interface SupportMessageView {
  id: string;
  authorId: string;
  authorName: string;
  authorRole: string;
  body: string;
  staffOnly: boolean;
  createdAt: string;
}

export interface SupportTicketView {
  id: string;
  memberId: string;
  subject: string;
  category: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  memberName?: string;
  memberEmail?: string;
  messages: SupportMessageView[];
}

export const supportApi = {
  create(subject: string, category: string, body: string) {
    return json<SupportTicketView>('/api/v1/support/tickets', 'POST', { subject, category, body });
  },
  listMine(page = 1) {
    return apiFetch<{ items: SupportTicketView[]; total: number; page: number; limit: number }>(
      `/api/v1/support/tickets?limit=20&page=${page}`,
    ).then((r) => r.body);
  },
  getMine(id: string) {
    return apiFetch<SupportTicketView>(`/api/v1/support/tickets/${encodeURIComponent(id)}`).then(
      (r) => r.body,
    );
  },
  replyMine(id: string, body: string) {
    return json<SupportTicketView>(
      `/api/v1/support/tickets/${encodeURIComponent(id)}/replies`,
      'POST',
      {
        body,
      },
    );
  },
  listStaff(status?: string, page = 1) {
    return apiFetch<{ items: SupportTicketView[]; total: number; page: number; limit: number }>(
      `/api/v1/admin/support/tickets${buildQuery({ status, limit: 20, page })}`,
    ).then((r) => r.body);
  },
  getStaff(id: string) {
    return apiFetch<SupportTicketView>(
      `/api/v1/admin/support/tickets/${encodeURIComponent(id)}`,
    ).then((r) => r.body);
  },
  replyStaff(id: string, body: string, status?: string, staffOnly?: boolean) {
    return json<SupportTicketView>(
      `/api/v1/admin/support/tickets/${encodeURIComponent(id)}/replies`,
      'POST',
      { body, status, staffOnly },
    );
  },
};

export interface PlatformSettingView {
  key: string;
  label: string;
  value: string;
  version: number;
  updatedAt: string | null;
  updatedById: string | null;
}

export const settingsApi = {
  public() {
    return apiFetch<Record<string, string>>('/api/v1/settings/public').then((r) => r.body);
  },
  list() {
    return apiFetch<{ items: PlatformSettingView[] }>('/api/v1/admin/settings').then((r) => r.body);
  },
  update(key: string, value: string, expectedVersion: number, reason: string) {
    return json<PlatformSettingView>(`/api/v1/admin/settings/${encodeURIComponent(key)}`, 'PATCH', {
      value,
      expectedVersion,
      reason,
    });
  },
  history(key: string) {
    return apiFetch<{
      items: Array<{ version: number; value: string; reason: string; createdAt: string }>;
    }>(`/api/v1/admin/settings/${encodeURIComponent(key)}/history`).then((r) => r.body);
  },
  restore(key: string, version: number, reason: string) {
    return json<PlatformSettingView>(
      `/api/v1/admin/settings/${encodeURIComponent(key)}/restore`,
      'POST',
      { version, reason },
    );
  },
};

export interface DeletionRequestView {
  id: string;
  userId: string;
  email: string;
  displayName: string;
  role: string;
  status: string;
  reason: string | null;
  holdReason: string | null;
  requestedAt: string;
}

export const deletionApi = {
  list() {
    return apiFetch<{ items: DeletionRequestView[] }>('/api/v1/admin/deletion-requests').then(
      (r) => r.body,
    );
  },
  preview(id: string) {
    return apiFetch<{
      status: string;
      blockers: string[];
      counts: Record<string, number>;
      dryRun: boolean;
    }>(`/api/v1/admin/deletion-requests/${encodeURIComponent(id)}/preview`).then((r) => r.body);
  },
  hold(id: string, reason: string) {
    return json(`/api/v1/admin/deletion-requests/${encodeURIComponent(id)}/hold`, 'POST', {
      reason,
    });
  },
  release(id: string) {
    return json(`/api/v1/admin/deletion-requests/${encodeURIComponent(id)}/release`, 'POST', {});
  },
  cancel(id: string, reason: string) {
    return json(`/api/v1/admin/deletion-requests/${encodeURIComponent(id)}/cancel`, 'POST', {
      reason,
    });
  },
  complete(id: string, reason: string, execute: boolean) {
    return json(`/api/v1/admin/deletion-requests/${encodeURIComponent(id)}/complete`, 'POST', {
      reason,
      execute,
    });
  },
  verifyAudit() {
    return apiFetch<{
      total: number;
      chained: number;
      legacyUnchained: number;
      valid: boolean;
      headHash: string | null;
    }>('/api/v1/admin/audit-logs/verify').then((r) => r.body);
  },
};

export async function checkApiHealth(): Promise<boolean> {
  try {
    const res = await fetch(`${API_BASE_URL}/api/v1/health/live`);
    return res.ok;
  } catch {
    return false;
  }
}
