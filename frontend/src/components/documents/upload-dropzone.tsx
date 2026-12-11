'use client';

import { useId, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import { UploadCloud } from 'lucide-react';
import { env } from '@/config/env';
import { cn } from '@/lib/utils';

export function UploadDropzone({ onFiles }: { onFiles: (files: File[]) => void }) {
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0); // dragenter/leave fire for child elements too

  const pick = () => input.current?.click();
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      pick();
    }
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    depth.current = 0;
    setDragging(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length) onFiles(files);
  };

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label="Upload documents: drop files here or press Enter to browse"
      onClick={pick}
      onKeyDown={onKey}
      onDragEnter={(e) => {
        e.preventDefault();
        depth.current++;
        setDragging(true);
      }}
      onDragLeave={() => {
        depth.current = Math.max(0, depth.current - 1);
        if (depth.current === 0) setDragging(false);
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={onDrop}
      className={cn(
        'flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed px-6 py-10 text-center transition',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600',
        dragging ? 'border-brand-500 bg-brand-50' : 'border-slate-300 bg-white hover:border-brand-500 hover:bg-slate-50',
      )}
    >
      <div className="rounded-full bg-brand-50 p-3 text-brand-600">
        <UploadCloud className="h-6 w-6" aria-hidden />
      </div>
      <p className="text-sm font-medium text-slate-900">
        {dragging ? 'Drop to upload' : <>Drag &amp; drop files, or <span className="text-brand-600">browse</span></>}
      </p>
      <p className="text-xs text-slate-500">PDF or TXT, up to {env.maxUploadMb} MB each</p>
      <input
        ref={input}
        id={inputId}
        type="file"
        multiple
        accept=".pdf,.txt,application/pdf,text/plain"
        className="hidden"
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = ''; // allow re-selecting the same file
          if (files.length) onFiles(files);
        }}
      />
    </div>
  );
}
