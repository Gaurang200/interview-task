import { FileSearch, Sparkles } from 'lucide-react';
import { pageLabel } from '@/components/chat/citation-dialog';
import { cn } from '@/lib/utils';
import type { ChatMessage, Citation } from '@/types';

export function MessageBubble({ message, onCitation }: { message: ChatMessage; onCitation: (c: Citation) => void }) {
  if (message.role === 'user') {
    return (
      <div className="flex justify-end">
        <p className="max-w-[85%] rounded-2xl rounded-br-md bg-brand-600 px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap text-white sm:max-w-[75%]">
          {message.content}
        </p>
      </div>
    );
  }

  const notFound = message.grounded === false;
  const citations = message.citations ?? [];
  return (
    <div className="flex gap-3">
      <Avatar />
      <div className="min-w-0 max-w-[85%] space-y-2 sm:max-w-[75%]">
        {notFound ? (
          <div role="status" className="rounded-2xl rounded-tl-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <p className="flex items-center gap-2 font-medium">
              <FileSearch className="h-4 w-4" aria-hidden /> Not found in your documents
            </p>
            <p className="mt-1 text-amber-800">{message.content}</p>
            <p className="mt-2 text-xs text-amber-700">Try rephrasing, check that the right documents are selected, or upload a document that covers this topic.</p>
          </div>
        ) : (
          <div className="rounded-2xl rounded-tl-md border border-slate-200 bg-white px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap shadow-xs">{message.content}</div>
        )}
        {citations.length > 0 && (
          <div>
            <p className="mb-1.5 text-xs font-medium text-slate-500">Sources</p>
            <ul className="flex flex-wrap gap-1.5">
              {citations.map((c, i) => (
                <li key={`${c.chunkId}-${i}`} className="min-w-0">
                  <button
                    onClick={() => onCitation(c)}
                    title={`${c.documentName}, ${pageLabel(c)}`}
                    className={cn(
                      'flex max-w-full items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-600 transition',
                      'hover:border-brand-500 hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-600',
                    )}
                  >
                    <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded bg-brand-50 text-[10px] font-semibold text-brand-700">{i + 1}</span>
                    <span className="truncate">{c.documentName}</span>
                    <span className="shrink-0 text-slate-400">· {pageLabel(c)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

export function Avatar() {
  return (
    <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-600 text-white">
      <Sparkles className="h-3.5 w-3.5" aria-hidden />
    </div>
  );
}

export function TypingIndicator() {
  return (
    <div className="flex gap-3" role="status" aria-live="polite">
      <Avatar />
      <div className="flex items-center gap-2 rounded-2xl rounded-tl-md border border-slate-200 bg-white px-4 py-3 shadow-xs">
        <span className="flex gap-1" aria-hidden>
          {[0, 150, 300].map((delay) => (
            <span key={delay} className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400" style={{ animationDelay: `${delay}ms` }} />
          ))}
        </span>
        <span className="text-xs text-slate-500">Searching your documents…</span>
      </div>
    </div>
  );
}
