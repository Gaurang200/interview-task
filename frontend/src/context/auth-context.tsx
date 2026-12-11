'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { UNAUTHORIZED_EVENT } from '@/lib/api-client';
import { tokenStorage } from '@/lib/token';
import { authService } from '@/services/auth.service';
import type { LoginValues, RegisterValues } from '@/lib/validations/auth';
import type { AuthPayload, User } from '@/types';

type Status = 'loading' | 'authenticated' | 'unauthenticated';

interface AuthContextValue {
  user: User | null;
  status: Status;
  login: (values: LoginValues) => Promise<void>;
  register: (values: RegisterValues) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [status, setStatus] = useState<Status>('loading');

  const clearSession = useCallback(() => {
    tokenStorage.clear();
    setUser(null);
    setStatus('unauthenticated');
  }, []);

  const applySession = useCallback(({ user, accessToken }: AuthPayload) => {
    tokenStorage.set(accessToken);
    setUser(user);
    setStatus('authenticated');
  }, []);

  // Restore session on first load.
  useEffect(() => {
    let cancelled = false;
    const restore = async () => {
      if (!tokenStorage.get()) return clearSession();
      try {
        const u = await authService.me();
        if (cancelled) return;
        setUser(u);
        setStatus('authenticated');
      } catch {
        if (!cancelled) clearSession();
      }
    };
    void restore();
    return () => {
      cancelled = true;
    };
  }, [clearSession]);

  // React to 401s raised by the Axios interceptor.
  useEffect(() => {
    const onUnauthorized = () => {
      clearSession();
      router.replace('/login');
    };
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
  }, [clearSession, router]);

  const login = useCallback(async (values: LoginValues) => applySession(await authService.login(values)), [applySession]);
  const register = useCallback(
    async (values: RegisterValues) => applySession(await authService.register(values)),
    [applySession],
  );
  const logout = useCallback(() => {
    clearSession();
    router.replace('/login');
  }, [clearSession, router]);

  const value = useMemo(() => ({ user, status, login, register, logout }), [user, status, login, register, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within <AuthProvider>');
  return ctx;
}
