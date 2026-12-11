'use client';

import { useRef, useState } from 'react';
import { FileText, FileUp, RotateCw, Trash2 } from 'lucide-react';
import { StatusBadge } from '@/components/documents/status-badge';
import { Button } from '@/components/ui/button';
import { formatBytes, formatDate } from '@/lib/format';
import type { DocumentItem } from '@/types';

interface DocumentListProps {
  items: DocumentItem[];
  onNewVersion: (doc: DocumentItem, file: File) => void;
  onRetry: (doc: DocumentItem) => Promise<void>;
  onDelete: (doc: DocumentItem) => void;
}

export function DocumentList({ items, onNewVersion, onRetry, onDelete }: DocumentListProps) {
  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      <div className="hidden grid-cols-[minmax(0,3fr)_5rem_6rem_minmax(0,2fr)_8rem_auto] gap-4 border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-medium tracking-wide text-slate-500 uppercase md:grid">
        <span>Name</span>
        <span>Version</span>
        <span>Size</span>
        <span>Uploaded</span>
        <span>Status</span>
        <span className="w-28 text-right">Actions</span>
      </div>
      <ul className="divide-y divide-slate-100">
        {items.map((doc) => (
          <DocumentRow key={doc.id} doc={doc} onNewVersion={onNewVersion} onRetry={onRetry} onDelete={onDelete} />
        ))}
      </ul>
    </div>
  );
}

function DocumentRow({ doc, onNewVersion, onRetry, onDelete }: { doc: DocumentItem } & Omit<DocumentListProps, 'items'>) {
  const { latest } = doc;
  const fileInput = useRef<HTMLInputElement>(null);
  const [retrying, setRetrying] = useState(false);
  const busy = doc.status === 'PROCESSING';
  const canRetry = doc.status === 'FAILED' || doc.status === 'UPLOADED';
  // A failed newer version does not take the older, working one offline.
  const stillServing = doc.status === 'FAILED' && doc.activeVersion !== null;

  return (
    <li className="px-4 py-3">
      <div className="grid items-center gap-x-4 gap-y-2 md:grid-cols-[minmax(0,3fr)_5rem_6rem_minmax(0,2fr)_8rem_auto]">
        <div className="flex min-w-0 items-center gap-3">
          <FileText className="h-5 w-5 shrink-0 text-slate-400" aria-hidden />
          <p className="truncate text-sm font-medium" title={latest.originalName}>
            {latest.originalName}
          </p>
        </div>
        <p className="text-sm text-slate-600">
          <span className="text-xs text-slate-400 md:hidden">Version </span>v{doc.latestVersion}
        </p>
        <p className="text-sm text-slate-600">{formatBytes(latest.fileSize)}</p>
        <p className="text-sm text-slate-600">{formatDate(latest.uploadedAt)}</p>
        <div>
          <StatusBadge status={doc.status} />
        </div>
        <div className="flex w-28 justify-start gap-1 md:justify-end">
          {canRetry && (
            <Button
              variant="ghost"
              className="px-2"
              loading={retrying}
              aria-label={`Retry processing ${latest.originalName}`}
              title="Retry processing"
              onClick={async () => {
                setRetrying(true);
                try {
                  await onRetry(doc);
                } finally {
                  setRetrying(false);
                }
              }}
            >
              {!retrying && <RotateCw className="h-4 w-4" aria-hidden />}
            </Button>
          )}
          <Button
            variant="ghost"
            className="px-2"
            disabled={busy}
            aria-label={`Upload a new version of ${doc.originalName}`}
            title={busy ? 'Wait for processing to finish' : 'Upload new version'}
            onClick={() => fileInput.current?.click()}
          >
            <FileUp className="h-4 w-4" aria-hidden />
          </Button>
          <Button variant="ghost" className="px-2 hover:bg-red-50 hover:text-red-600" aria-label={`Delete ${doc.originalName}`} title="Delete" onClick={() => onDelete(doc)}>
            <Trash2 className="h-4 w-4" aria-hidden />
          </Button>
          <input
            ref={fileInput}
            type="file"
            accept=".pdf,.txt,application/pdf,text/plain"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) onNewVersion(doc, file);
            }}
          />
        </div>
      </div>

      {doc.status === 'FAILED' && (
        <p role="alert" className="mt-2 rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-xs text-red-700">
          <span className="font-medium">Processing failed:</span> {latest.extraction?.errorMessage ?? 'Unknown error.'}
          {stillServing && <> Version {doc.activeVersion} is still being used for answers.</>}
        </p>
      )}
      {doc.status === 'UPLOADED' && <p className="mt-2 text-xs text-slate-500">Uploaded but not processed yet. Use retry to start processing.</p>}
    </li>
  );
}
