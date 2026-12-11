import { AlertCircle, CheckCircle2, FileText, X } from 'lucide-react';
import { Progress } from '@/components/ui/progress';
import type { UploadItem } from '@/hooks/use-upload-queue';

export function UploadQueue({ items, onDismiss }: { items: UploadItem[]; onDismiss: (id: string) => void }) {
  if (items.length === 0) return null;
  return (
    <ul className="space-y-2" aria-label="Uploads">
      {items.map((item) => (
        <li key={item.id} className="rounded-lg border border-slate-200 bg-white px-4 py-3">
          <div className="flex items-center gap-3">
            {item.state === 'error' ? (
              <AlertCircle className="h-4 w-4 shrink-0 text-red-500" aria-hidden />
            ) : item.state === 'done' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" aria-hidden />
            ) : (
              <FileText className="h-4 w-4 shrink-0 text-slate-400" aria-hidden />
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">
                {item.fileName}
                {item.versionOf && <span className="font-normal text-slate-500"> · new version of {item.versionOf}</span>}
              </p>
              {item.state === 'error' && <p className="text-xs text-red-600">{item.error}</p>}
              {item.state === 'uploading' && <Progress value={item.progress} className="mt-1.5" />}
              {item.state === 'starting' && <p className="text-xs text-slate-500">Starting processing…</p>}
              {item.state === 'done' && <p className="text-xs text-emerald-600">Uploaded. Processing has started.</p>}
            </div>
            {item.state === 'uploading' && <span className="text-xs tabular-nums text-slate-500">{item.progress}%</span>}
            {(item.state === 'error' || item.state === 'done') && (
              <button onClick={() => onDismiss(item.id)} aria-label={`Dismiss ${item.fileName}`} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600">
                <X className="h-4 w-4" aria-hidden />
              </button>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
