/* eslint-disable react-refresh/only-export-components -- useAuth is the
   hook for this file's AuthProvider; they belong together by design. */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { ApiError, authApi, usersApi, type PrivateUser } from './api';

/**
 * Authentication state for the app (Phase 3).
 *
 * The session lives in an HttpOnly cookie, so the context restores
 * the user with GET /users/me on load. A 401 there simply means
 * "not logged in" and is not an error.
 */
interface AuthContextValue {
  user: PrivateUser | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (data: {
    displayName: string;
    email: string;
    password: string;
    acceptTerms: boolean;
  }) => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }): React.ReactElement {
  const [user, setUser] = useState<PrivateUser | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshUser = useCallback(async () => {
    try {
      setUser(await usersApi.getMe());
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setUser(null);
      } else {
        // The API is unreachable or errored: stay logged out rather
        // than blocking the page on an auth check.
        setUser(null);
      }
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function restoreSession(): Promise<void> {
      try {
        await refreshUser();
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void restoreSession();
    return () => {
      cancelled = true;
    };
  }, [refreshUser]);

  const login = useCallback(async (email: string, password: string) => {
    const { user: loggedIn } = await authApi.login({ email, password });
    setUser(loggedIn);
  }, []);

  const register = useCallback(
    async (data: {
      displayName: string;
      email: string;
      password: string;
      acceptTerms: boolean;
    }) => {
      const { user: created } = await authApi.register(data);
      setUser(created);
    },
    [],
  );

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } finally {
      setUser(null);
    }
  }, []);

  const value = useMemo(
    () => ({ user, loading, login, register, logout, refreshUser }),
    [user, loading, login, register, logout, refreshUser],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (ctx === null) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
