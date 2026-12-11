import Link from 'next/link';
import { Sparkles } from 'lucide-react';
import { env } from '@/config/env';

export function Logo() {
  return (
    <Link href="/dashboard" className="flex items-center gap-2 font-semibold text-slate-900">
      <span className="rounded-lg bg-brand-600 p-1.5 text-white">
        <Sparkles className="h-4 w-4" aria-hidden />
      </span>
      {env.appName}
    </Link>
  );
}
