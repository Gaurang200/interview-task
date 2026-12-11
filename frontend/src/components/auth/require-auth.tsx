'use client';

import { useEffect, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { FullPageSpinner } from '@/components/common/spinner';
import { useAuth } from '@/context/auth-context';

/** Guards children behind authentication (mode="private") or keeps signed-in users out of auth pages (mode="guest"). */
export function AuthGate({ mode, children }: { mode: 'private' | 'guest'; children: ReactNode }) {
  const { status } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (mode === 'private' && status === 'unauthenticated') router.replace('/login');
    if (mode === 'guest' && status === 'authenticated') router.replace('/dashboard');
  }, [mode, status, router]);

  const allowed = mode === 'private' ? status === 'authenticated' : status === 'unauthenticated';
  return allowed ? <>{children}</> : <FullPageSpinner />;
}
