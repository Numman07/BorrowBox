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

function json<T>(path: string, method: string, data: unknown, csrf = true): Promise<T> {
  return apiFetch<T>(path, {
    method,
    csrf,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  }).then((r) => r.body);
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

export async function checkApiHealth(): Promise<boolean> {
  try {
    const res = await fetch(`${API_BASE_URL}/api/v1/health/live`);
    return res.ok;
  } catch {
    return false;
  }
}
