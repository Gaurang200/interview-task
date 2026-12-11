import Link from 'next/link';
import { Sparkles } from 'lucide-react';
import { cn } from '@/lib/utils';
import { env } from '@/config/env';

export function Logo({ href = '/dashboard', tone = 'light' }: { href?: string; tone?: 'light' | 'dark' }) {
  return (
    <Link
      href={href}
      className={cn('flex items-center gap-2 font-semibold tracking-tight', tone === 'dark' ? 'text-white' : 'text-slate-900')}
    >
      <span className="rounded-lg bg-brand-600 p-1.5 text-white shadow-sm shadow-brand-600/30">
        <Sparkles className="h-4 w-4" aria-hidden />
      </span>
      {env.appName}
    </Link>
  );
}
