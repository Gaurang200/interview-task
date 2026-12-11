'use client';

import Link from 'next/link';
import { CheckCircle2, FileText, Loader2, UploadCloud, XCircle } from 'lucide-react';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { PageHeader } from '@/components/common/page-header';
import { Spinner } from '@/components/common/spinner';
import { StatCard } from '@/components/dashboard/stat-card';
import { StatusBadge } from '@/components/documents/status-badge';
import { Card } from '@/components/ui/card';
import { useAuth } from '@/context/auth-context';
import { useDocuments } from '@/hooks/use-documents';
import { formatBytes, formatDate } from '@/lib/format';

const uploadLink = (
  <Link href="/documents" className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700">
    <UploadCloud className="h-4 w-4" aria-hidden /> Upload documents
  </Link>
);

export default function DashboardPage() {
  const { user } = useAuth();
  const { data, error, loading, refresh } = useDocuments({ limit: 100 });
  const items = data?.items ?? [];
  const count = (s: string) => items.filter((d) => d.status === s).length;
  const partial = data !== null && data.total > items.length;

  return (
    <>
      <PageHeader title={`Welcome, ${user?.name.split(' ')[0] ?? ''}`} description="Your ViralLens overview." actions={uploadLink} />

      {loading && <Spinner label="Loading overview…" />}
      {error && !data && <ErrorState message={error} onRetry={refresh} />}

      {data && data.total === 0 && (
        <EmptyState icon={FileText} title="No documents yet" description="Upload a PDF or TXT file to get started. Stats and recent activity will appear here." />
      )}

      {data && data.total > 0 && (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Total documents" value={data.total} icon={FileText} />
            <StatCard label="Ready" value={count('COMPLETED')} icon={CheckCircle2} tone="bg-emerald-50 text-emerald-600" />
            <StatCard label="Processing" value={count('PROCESSING') + count('UPLOADED')} icon={Loader2} tone="bg-amber-50 text-amber-600" />
            <StatCard label="Failed" value={count('FAILED')} icon={XCircle} tone="bg-red-50 text-red-600" />
          </div>
          {partial && <p className="-mt-3 text-xs text-slate-500">Status counts cover your 100 most recent documents.</p>}

          <Card className="p-0">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3">
              <h2 className="font-medium">Recently uploaded</h2>
              <Link href="/documents" className="text-sm font-medium text-brand-600 hover:underline">
                View all
              </Link>
            </div>
            <ul className="divide-y divide-slate-100">
              {items.slice(0, 5).map((doc) => (
                <li key={doc.id} className="px-5 py-3">
                  <div className="flex items-center gap-3">
                    <FileText className="h-5 w-5 shrink-0 text-slate-400" aria-hidden />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{doc.latest.originalName}</p>
                      <p className="text-xs text-slate-500">
                        v{doc.latestVersion} · {formatBytes(doc.latest.fileSize)} · {formatDate(doc.latest.uploadedAt)}
                      </p>
                    </div>
                    <StatusBadge status={doc.status} />
                  </div>
                  {doc.status === 'FAILED' && (
                    <p role="alert" className="mt-2 ml-8 text-xs text-red-600">
                      {doc.latest.extraction?.errorMessage ?? 'Processing failed.'}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}
    </>
  );
}
