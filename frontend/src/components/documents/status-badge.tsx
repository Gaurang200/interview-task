import { CheckCircle2, CircleDashed, Loader2, XCircle, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { DocumentStatus } from '@/types';

const config: Record<DocumentStatus, { label: string; icon: LucideIcon; className: string; spin?: boolean }> = {
  UPLOADED: { label: 'Queued', icon: CircleDashed, className: 'bg-slate-100 text-slate-700' },
  PROCESSING: { label: 'Processing', icon: Loader2, className: 'bg-amber-50 text-amber-700', spin: true },
  COMPLETED: { label: 'Ready', icon: CheckCircle2, className: 'bg-emerald-50 text-emerald-700' },
  FAILED: { label: 'Failed', icon: XCircle, className: 'bg-red-50 text-red-700' },
};

export const STATUS_LABELS: Record<DocumentStatus, string> = {
  UPLOADED: 'Queued',
  PROCESSING: 'Processing',
  COMPLETED: 'Ready',
  FAILED: 'Failed',
};

export function StatusBadge({ status }: { status: DocumentStatus }) {
  const { label, icon: Icon, className, spin } = config[status];
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium', className)}>
      <Icon className={cn('h-3 w-3', spin && 'animate-spin')} aria-hidden />
      {label}
    </span>
  );
}
