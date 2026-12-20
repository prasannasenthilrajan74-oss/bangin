import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { RoleCode } from '@bangin/shared-contracts';
import {
  api,
  clearStoredAuth,
  loadStoredAuth,
  onAuthInvalidated,
  saveStoredAuth,
} from '../lib/api';
import type { AuthUserDto } from '../lib/types';

interface AuthContextValue {
  user: AuthUserDto | null;
  isAuthenticated: boolean;
  isAdmin: boolean;
  isInitializing: boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export class NonAdminRoleError extends Error {
  constructor() {
    super('Access denied: Administrator (ADMIN) role is required for the Centralized Admin Portal.');
    this.name = 'NonAdminRoleError';
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUserDto | null>(() => {
    const stored = loadStoredAuth();
    if (stored.accessToken && stored.user?.role === RoleCode.ADMIN && stored.user.isActive) {
      return stored.user;
    }
    return null;
  });
  const [isInitializing, setIsInitializing] = useState<boolean>(() => {
    const stored = loadStoredAuth();
    return Boolean(stored.accessToken && stored.user?.role === RoleCode.ADMIN);
  });

  useEffect(() => {
    const unsubscribe = onAuthInvalidated(() => {
      setUser(null);
      setIsInitializing(false);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    const stored = loadStoredAuth();
    if (!stored.accessToken || stored.user?.role !== RoleCode.ADMIN) {
      if (stored.accessToken) {
        clearStoredAuth();
      }
      setIsInitializing(false);
      return;
    }

    let cancelled = false;
    api.auth
      .me()
      .then((me) => {
        if (cancelled) return;
        if (me.role !== RoleCode.ADMIN || !me.isActive) {
          clearStoredAuth();
          setUser(null);
        } else {
          setUser(me);
        }
      })
      .catch(() => {
        if (!cancelled) {
          clearStoredAuth();
          setUser(null);
        }
      })
      .finally(() => {
        if (!cancelled) setIsInitializing(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(async (username: string, password: string) => {
    const session = await api.auth.login({ username, password });
    if (session.user.role !== RoleCode.ADMIN) {
      clearStoredAuth();
      setUser(null);
      throw new NonAdminRoleError();
    }
    if (!session.user.isActive) {
      clearStoredAuth();
      setUser(null);
      throw new Error('This administrator account is deactivated.');
    }
    saveStoredAuth(session);
    setUser(session.user);
  }, []);

  const logout = useCallback(async () => {
    const stored = loadStoredAuth();
    try {
      if (stored.accessToken) {
        await api.auth.logout(stored.refreshToken ?? undefined);
      }
    } catch {
      // Ignore network/401 errors during logout cleanup
    } finally {
      clearStoredAuth();
      setUser(null);
    }
  }, []);

  const isAdmin = Boolean(user && user.role === RoleCode.ADMIN && user.isActive);

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated: isAdmin,
        isAdmin,
        isInitializing,
        login,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
