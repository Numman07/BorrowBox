import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { ApiError, authApi } from './api';

/**
 * API client unit tests: cookies, CSRF header, error shape.
 * The network is mocked; the real end-to-end behaviour is covered
 * by the API e2e specs and the Playwright browser test.
 */
describe('ApiError', () => {
  it('exposes field-level messages', () => {
    const error = new ApiError(400, 'VALIDATION_ERROR', 'Please correct the fields.', [
      { field: 'password', message: 'Password must be at least 12 characters.' },
    ]);
    expect(error.status).toBe(400);
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.fieldMessage('password')).toBe('Password must be at least 12 characters.');
    expect(error.fieldMessage('email')).toBeUndefined();
  });
});

describe('authApi', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    document.cookie = 'borrowbox_csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends cookies and the CSRF token on mutations', async () => {
    document.cookie = 'borrowbox_csrf=abc123token';
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      text: () => Promise.resolve(JSON.stringify({ user: { id: '1' } })),
    });
    await authApi.login({ email: 'a@borrowbox.local', password: 'TestPassword123456' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [
      string,
      RequestInit & { headers: Record<string, string> },
    ];
    expect(url).toContain('/api/v1/auth/login');
    expect(init.credentials).toBe('include');
    expect(init.headers['X-CSRF-Token']).toBe('abc123token');
    expect(init.headers['Content-Type']).toBe('application/json');
  });

  it('throws an ApiError with field details on a 400', async () => {
    document.cookie = 'borrowbox_csrf=abc123token';
    fetchMock.mockResolvedValue({
      ok: false,
      status: 400,
      text: () =>
        Promise.resolve(
          JSON.stringify({
            statusCode: 400,
            code: 'VALIDATION_ERROR',
            message: 'Please correct the highlighted fields.',
            details: [{ field: 'password', message: 'Password must be at least 12 characters.' }],
          }),
        ),
    });
    await expect(
      authApi.register({
        displayName: 'Test',
        email: 'a@borrowbox.local',
        password: 'short',
        acceptTerms: true,
      }),
    ).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
    });
    try {
      await authApi.register({
        displayName: 'Test',
        email: 'a@borrowbox.local',
        password: 'short',
        acceptTerms: true,
      });
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).fieldMessage('password')).toBe(
        'Password must be at least 12 characters.',
      );
    }
  });

  it('fetches a CSRF cookie first when none is present', async () => {
    // The mock must return real Promises: ensureCsrfCookie calls
    // .catch() on the fetch result.
    fetchMock.mockImplementation((url: string) => {
      if (url.endsWith('/api/v1/health/live')) {
        document.cookie = 'borrowbox_csrf=fresh-token';
        return Promise.resolve({
          ok: true,
          status: 200,
          text: () => Promise.resolve(JSON.stringify({ status: 'ok' })),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        text: () => Promise.resolve(JSON.stringify({ user: { id: '1' } })),
      });
    });
    await authApi.login({ email: 'a@borrowbox.local', password: 'TestPassword123456' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [, init] = fetchMock.mock.calls[1] as [
      string,
      RequestInit & { headers: Record<string, string> },
    ];
    expect(init.headers['X-CSRF-Token']).toBe('fresh-token');
  });
});
