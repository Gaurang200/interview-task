import type { ReactNode } from 'react';
import { AuthGate } from '@/components/auth/require-auth';
import { Logo } from '@/components/layout/logo';
import { Card } from '@/components/ui/card';

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <AuthGate mode="guest">
      <div className="flex min-h-screen flex-col items-center justify-center gap-6 px-4 py-10">
        <Logo />
        <Card className="w-full max-w-sm sm:p-7">{children}</Card>
      </div>
    </AuthGate>
  );
}
