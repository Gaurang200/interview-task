'use client';

import { X } from 'lucide-react';
import { useEffect } from 'react';
import { Logo } from './logo';
import { NavLinks } from './nav-links';

export function MobileNav({ open, onClose }: { open: boolean; onClose: () => void }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
      <div className="absolute inset-0 bg-slate-900/40" onClick={onClose} aria-hidden />
      <div className="absolute inset-y-0 left-0 flex w-64 flex-col gap-6 bg-white p-4 shadow-xl">
        <div className="flex items-center justify-between px-2 pt-1">
          <Logo />
          <button onClick={onClose} aria-label="Close menu" className="rounded-md p-1 text-slate-500 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>
        <NavLinks onNavigate={onClose} />
      </div>
    </div>
  );
}
