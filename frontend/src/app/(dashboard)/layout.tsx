import type { ReactNode } from 'react';
import { AuthGate } from '@/components/auth/require-auth';
import { AppShell } from '@/components/layout/app-shell';

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return (
    <AuthGate mode="private">
      <AppShell>{children}</AppShell>
    </AuthGate>
  );
}
