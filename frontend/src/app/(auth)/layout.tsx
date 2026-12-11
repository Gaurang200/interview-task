import type { ReactNode } from 'react';
import { BarChart3, ShieldCheck, Sparkles } from 'lucide-react';
import { AuthGate } from '@/components/auth/require-auth';
import { Logo } from '@/components/layout/logo';
import { env } from '@/config/env';

const highlights = [
  { icon: Sparkles, text: 'Ask questions and get answers grounded in your documents' },
  { icon: BarChart3, text: 'Every answer cites the exact source it came from' },
  { icon: ShieldCheck, text: 'Your documents stay private to your account' },
];

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <AuthGate mode="guest">
      <div className="grid min-h-screen lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <aside className="relative hidden overflow-hidden bg-slate-950 p-12 text-white lg:flex lg:flex-col lg:justify-between">
          <div
            aria-hidden
            className="pointer-events-none absolute -top-32 -left-24 h-96 w-96 rounded-full bg-brand-600/40 blur-3xl"
          />
          <div
            aria-hidden
            className="pointer-events-none absolute -right-24 bottom-0 h-96 w-96 rounded-full bg-violet-500/20 blur-3xl"
          />
          <Logo href="/" tone="dark" />
          <div className="relative max-w-md">
            <h2 className="text-3xl font-semibold leading-tight tracking-tight">
              Understand what makes content go viral.
            </h2>
            <ul className="mt-8 space-y-4">
              {highlights.map(({ icon: Icon, text }) => (
                <li key={text} className="flex items-start gap-3 text-sm text-slate-300">
                  <span className="mt-0.5 rounded-md bg-white/10 p-1.5">
                    <Icon className="h-4 w-4 text-brand-100" aria-hidden />
                  </span>
                  {text}
                </li>
              ))}
            </ul>
          </div>
          <p className="relative text-xs text-slate-500">© {new Date().getFullYear()} {env.appName}</p>
        </aside>

        <main className="flex flex-col items-center justify-center px-5 py-10 sm:px-8">
          <div className="mb-10 lg:hidden">
            <Logo href="/" />
          </div>
          <div className="w-full max-w-sm">{children}</div>
        </main>
      </div>
    </AuthGate>
  );
}
