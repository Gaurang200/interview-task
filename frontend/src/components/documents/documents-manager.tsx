'use client';

import { useState } from 'react';
import { FileText } from 'lucide-react';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState, FormError } from '@/components/common/error-state';
import { Spinner } from '@/components/common/spinner';
import { DocumentList } from '@/components/documents/document-list';
import { UploadDropzone } from '@/components/documents/upload-dropzone';
import { UploadQueue } from '@/components/documents/upload-queue';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { useDocuments } from '@/hooks/use-documents';
import { useUploadQueue } from '@/hooks/use-upload-queue';
import { getErrorMessage } from '@/lib/api-client';
import { documentService } from '@/services/document.service';
import type { DocumentItem } from '@/types';

export function DocumentsManager() {
  const [page, setPage] = useState(1);
  const { data, error, loading, refresh } = useDocuments({ page });
  const { items: uploads, enqueue, dismiss } = useUploadQueue(refresh);
  const [toDelete, setToDelete] = useState<DocumentItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const confirmDelete = async () => {
    if (!toDelete) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await documentService.remove(toDelete.id);
      // Deleting the last item of a later page would leave an empty page.
      if (data && data.items.length === 1 && page > 1) setPage(page - 1);
      setToDelete(null);
      refresh();
    } catch (e) {
      setDeleteError(getErrorMessage(e));
    } finally {
      setDeleting(false);
    }
  };

  const retry = async (doc: DocumentItem) => {
    setActionError(null);
    try {
      await documentService.process(doc.id);
    } catch (e) {
      setActionError(getErrorMessage(e));
    } finally {
      refresh();
    }
  };

  return (
    <div className="space-y-6">
      <UploadDropzone onFiles={(files) => enqueue(files)} />
      <UploadQueue items={uploads} onDismiss={dismiss} />
      <FormError message={actionError} />

      {loading && <Spinner label="Loading documents…" />}
      {error && !data && <ErrorState message={error} onRetry={refresh} />}
      {data && data.items.length === 0 && (
        <EmptyState icon={FileText} title="No documents yet" description="Upload a PDF or TXT file above to get started." />
      )}
      {data && data.items.length > 0 && (
        <>
          <DocumentList
            items={data.items}
            onNewVersion={(doc, file) => enqueue([file], { documentId: doc.id, name: doc.originalName })}
            onRetry={retry}
            onDelete={(doc) => {
              setDeleteError(null);
              setToDelete(doc);
            }}
          />
          {data.totalPages > 1 && (
            <div className="flex items-center justify-between text-sm text-slate-600">
              <span>
                Page {data.page} of {data.totalPages} · {data.total} documents
              </span>
              <div className="flex gap-2">
                <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                  Previous
                </Button>
                <Button variant="secondary" disabled={page >= data.totalPages} onClick={() => setPage(page + 1)}>
                  Next
                </Button>
              </div>
            </div>
          )}
        </>
      )}

      <ConfirmDialog
        open={toDelete !== null}
        title="Delete document?"
        description={
          <>
            <span className="font-medium text-slate-900">{toDelete?.originalName}</span> and all of its versions, extracted text and search data will be permanently removed.
            This cannot be undone.
          </>
        }
        confirmLabel="Delete"
        loading={deleting}
        error={deleteError}
        onConfirm={confirmDelete}
        onCancel={() => setToDelete(null)}
      />
    </div>
  );
}
