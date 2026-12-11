'use client';

import Link from 'next/link';
import { FileText, MessageSquarePlus, Trash2, X } from 'lucide-react';
import { StatusBadge } from '@/components/documents/status-badge';
import { formatRelative } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { Conversation, DocumentItem } from '@/types';

interface ChatSidebarProps {
  open: boolean;
  onClose: () => void;
  conversations: Conversation[];
  conversationsError: string | null;
  activeId: string | null;
  onNew: () => void;
  onOpen: (id: string) => void;
  onDelete: (c: Conversation) => void;
  documents: DocumentItem[] | null;
  /** Ids chosen to restrict answers to; empty means all documents. */
  selected: string[];
  onToggleDocument: (id: string) => void;
  onClearSelection: () => void;
}

export function ChatSidebar(p: ChatSidebarProps) {
  return (
    <>
      {p.open && <div className="fixed inset-0 z-30 bg-slate-900/40 lg:hidden" onClick={p.onClose} aria-hidden />}
      <aside
        aria-label="Conversations and documents"
        className={cn(
          'fixed inset-y-0 left-0 z-40 flex w-80 max-w-[85vw] flex-col border-r border-slate-200 bg-white transition-transform lg:static lg:z-auto lg:w-72 lg:translate-x-0 lg:transition-none',
          p.open ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <div className="flex items-center gap-2 p-3">
          <button
            onClick={() => {
              p.onNew();
              p.onClose();
            }}
            className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700"
          >
            <MessageSquarePlus className="h-4 w-4" aria-hidden /> New conversation
          </button>
          <button onClick={p.onClose} aria-label="Close panel" className="rounded-md p-2 text-slate-500 hover:bg-slate-100 lg:hidden">
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>

        <section className="flex min-h-0 flex-1 flex-col" aria-labelledby="conv-heading">
          <h2 id="conv-heading" className="px-4 pb-1 text-xs font-medium tracking-wide text-slate-500 uppercase">
            Conversations
          </h2>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
            {p.conversationsError && <p className="px-2 py-2 text-xs text-red-600">{p.conversationsError}</p>}
            {!p.conversationsError && p.conversations.length === 0 && <p className="px-2 py-2 text-xs text-slate-500">No conversations yet.</p>}
            <ul className="space-y-0.5">
              {p.conversations.map((c) => (
                <li key={c.id} className="group relative">
                  <button
                    onClick={() => {
                      p.onOpen(c.id);
                      p.onClose();
                    }}
                    aria-current={c.id === p.activeId ? 'true' : undefined}
                    className={cn('w-full rounded-lg px-3 py-2 pr-9 text-left transition hover:bg-slate-100', c.id === p.activeId && 'bg-brand-50 hover:bg-brand-50')}
                  >
                    <span className={cn('block truncate text-sm', c.id === p.activeId ? 'font-medium text-brand-700' : 'text-slate-700')}>{c.title}</span>
                    <span className="block text-xs text-slate-400">{formatRelative(c.updatedAt)}</span>
                  </button>
                  <button
                    onClick={() => p.onDelete(c)}
                    aria-label={`Delete conversation ${c.title}`}
                    className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-1.5 text-slate-400 opacity-100 hover:bg-red-50 hover:text-red-600 focus-visible:opacity-100 lg:opacity-0 lg:group-hover:opacity-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="flex max-h-[45%] min-h-0 flex-col border-t border-slate-200" aria-labelledby="docs-heading">
          <div className="flex items-center justify-between px-4 pt-3 pb-1">
            <h2 id="docs-heading" className="text-xs font-medium tracking-wide text-slate-500 uppercase">
              Documents
            </h2>
            {p.selected.length > 0 && (
              <button onClick={p.onClearSelection} className="text-xs font-medium text-brand-600 hover:underline">
                Use all
              </button>
            )}
          </div>
          <p className="px-4 pb-1 text-[11px] text-slate-400">{p.selected.length ? `Answering from ${p.selected.length} selected` : 'Answering from all ready documents'}</p>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
            {p.documents && p.documents.length === 0 && (
              <p className="px-2 py-2 text-xs text-slate-500">
                No documents yet.{' '}
                <Link href="/documents" className="font-medium text-brand-600 hover:underline">
                  Upload one
                </Link>
              </p>
            )}
            <ul className="space-y-0.5">
              {p.documents?.map((d) => {
                // Only a document with a processed (active) version can answer questions.
                const searchable = d.activeVersion !== null;
                const checked = p.selected.includes(d.id);
                return (
                  <li key={d.id}>
                    <label className={cn('flex items-start gap-2 rounded-lg px-2 py-1.5', searchable ? 'cursor-pointer hover:bg-slate-100' : 'opacity-60')}>
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!searchable}
                        onChange={() => p.onToggleDocument(d.id)}
                        className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 accent-brand-600"
                      />
                      <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm text-slate-700" title={d.originalName}>
                          {d.originalName}
                        </span>
                        {!searchable && <StatusBadge status={d.status} />}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>
      </aside>
    </>
  );
}
