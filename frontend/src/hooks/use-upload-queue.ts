'use client';

import { useCallback, useRef, useState } from 'react';
import { env } from '@/config/env';
import { getErrorMessage } from '@/lib/api-client';
import { documentService } from '@/services/document.service';

export interface UploadItem {
  id: string;
  fileName: string;
  /** Set when the file is a new version of an existing document. */
  versionOf?: string;
  progress: number;
  state: 'uploading' | 'starting' | 'done' | 'error';
  error?: string;
}

export interface UploadTarget {
  documentId: string;
  name: string;
}

const MAX_BYTES = env.maxUploadMb * 1024 * 1024;

export function validateFile(file: File): string | null {
  if (!/\.(pdf|txt)$/i.test(file.name)) return 'Only PDF and TXT files are supported.';
  if (file.size === 0) return 'The file is empty.';
  if (file.size > MAX_BYTES) return `The file is larger than ${env.maxUploadMb} MB.`;
  return null;
}

/**
 * Uploads files one at a time, then starts processing of each. `onSettled` fires after every file so the
 * document list can refresh.
 */
export function useUploadQueue(onSettled: () => void) {
  const [items, setItems] = useState<UploadItem[]>([]);
  const chain = useRef<Promise<void>>(Promise.resolve());

  const patch = useCallback((id: string, change: Partial<UploadItem>) => {
    setItems((list) => list.map((i) => (i.id === id ? { ...i, ...change } : i)));
  }, []);
  const dismiss = useCallback((id: string) => setItems((list) => list.filter((i) => i.id !== id)), []);

  const run = useCallback(
    async (id: string, file: File, target?: UploadTarget) => {
      try {
        const onProgress = (progress: number) => patch(id, { progress });
        const doc = target
          ? await documentService.uploadVersion(target.documentId, file, onProgress)
          : await documentService.upload(file, onProgress);
        patch(id, { state: 'starting', progress: 100 });
        try {
          await documentService.process(doc.id);
        } catch (e) {
          // The file is stored; only the start of processing failed. The list offers a retry.
          patch(id, { state: 'error', error: `Uploaded, but processing could not start: ${getErrorMessage(e)}` });
          return;
        }
        patch(id, { state: 'done' });
        setTimeout(() => dismiss(id), 4000);
      } catch (e) {
        patch(id, { state: 'error', error: getErrorMessage(e) });
      } finally {
        onSettled();
      }
    },
    [patch, dismiss, onSettled],
  );

  const enqueue = useCallback(
    (files: File[], target?: UploadTarget) => {
      for (const file of files) {
        const id = crypto.randomUUID();
        const problem = validateFile(file);
        setItems((list) => [
          ...list,
          { id, fileName: file.name, versionOf: target?.name, progress: 0, state: problem ? 'error' : 'uploading', error: problem ?? undefined },
        ]);
        if (!problem) chain.current = chain.current.then(() => run(id, file, target));
      }
    },
    [run],
  );

  return { items, enqueue, dismiss };
}
