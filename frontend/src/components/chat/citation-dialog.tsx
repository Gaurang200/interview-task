'use client';

import { useEffect, useRef } from 'react';
import { BookOpen, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { Citation } from '@/types';

export function pageLabel(c: Citation): string {
  return c.pageEnd > c.pageNumber ? `pp. ${c.pageNumber}–${c.pageEnd}` : `p. ${c.pageNumber}`;
}

/** Shows where a citation comes from: document, version, page and the supporting passage. */
export function CitationDialog({ citation, onClose }: { citation: Citation | null; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (citation && !dialog.open) dialog.showModal();
    if (!citation && dialog.open) dialog.close();
  }, [citation]);

  return (
    <dialog
      ref={ref}
      aria-label="Citation source"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      className="m-auto w-[calc(100%-2rem)] max-w-lg rounded-xl border border-slate-200 bg-white p-0 shadow-xl backdrop:bg-slate-900/40"
    >
      {citation && (
        <>
          <div className="flex items-start gap-3 border-b border-slate-100 p-5">
            <div className="rounded-lg bg-brand-50 p-2 text-brand-600">
              <BookOpen className="h-5 w-5" aria-hidden />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="truncate font-semibold" title={citation.documentName}>
                {citation.documentName}
              </h2>
              <p className="mt-0.5 text-sm text-slate-500">
                Page {citation.pageEnd > citation.pageNumber ? `${citation.pageNumber}–${citation.pageEnd}` : citation.pageNumber} · Version {citation.documentVersion}
              </p>
            </div>
            <button onClick={onClose} aria-label="Close" className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600">
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>
          <div className="max-h-[50vh] overflow-y-auto p-5">
            <p className="mb-2 text-xs font-medium tracking-wide text-slate-500 uppercase">Supporting passage</p>
            <blockquote className="border-l-2 border-brand-500 pl-3 text-sm leading-relaxed whitespace-pre-wrap text-slate-700">{citation.text}</blockquote>
          </div>
          <div className="flex justify-end rounded-b-xl border-t border-slate-100 bg-slate-50 px-5 py-3">
            <Button variant="secondary" onClick={onClose}>
              Close
            </Button>
          </div>
        </>
      )}
    </dialog>
  );
}
