'use client';

import { useRef, useState, type KeyboardEvent } from 'react';
import { ArrowUp } from 'lucide-react';
import { cn } from '@/lib/utils';

const MAX = 2000; // matches the backend limit

export function MessageComposer({ onSend, disabled, placeholder }: { onSend: (text: string) => void; disabled?: boolean; placeholder?: string }) {
  const [value, setValue] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);
  const text = value.trim();
  const canSend = text.length > 0 && !disabled;

  const resize = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  };

  const submit = () => {
    if (!canSend) return;
    onSend(text);
    setValue('');
    requestAnimationFrame(resize);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    // Enter sends, Shift+Enter inserts a newline. Ignore Enter that confirms an IME composition.
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  return (
    <div className="border-t border-slate-200 bg-white p-3 sm:p-4">
      <div className="mx-auto flex max-w-3xl items-end gap-2 rounded-xl border border-slate-300 bg-white p-2 shadow-xs focus-within:border-brand-500 focus-within:ring-4 focus-within:ring-brand-500/10">
        <textarea
          ref={ref}
          rows={1}
          value={value}
          maxLength={MAX}
          aria-label="Message"
          placeholder={placeholder ?? 'Ask a question about your documents…'}
          onChange={(e) => {
            setValue(e.target.value);
            resize();
          }}
          onKeyDown={onKeyDown}
          className="max-h-40 min-h-9 flex-1 resize-none bg-transparent px-2 py-1.5 text-sm outline-none placeholder:text-slate-400"
        />
        <button
          onClick={submit}
          disabled={!canSend}
          aria-label="Send message"
          className={cn(
            'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-white transition',
            canSend ? 'bg-brand-600 hover:bg-brand-700' : 'cursor-not-allowed bg-slate-300',
          )}
        >
          <ArrowUp className="h-4 w-4" aria-hidden />
        </button>
      </div>
      <p className="mx-auto mt-1.5 flex max-w-3xl justify-between px-1 text-[11px] text-slate-400">
        <span>Enter to send · Shift+Enter for a new line</span>
        {value.length > MAX * 0.8 && <span className="tabular-nums">{value.length}/{MAX}</span>}
      </p>
    </div>
  );
}
