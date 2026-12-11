'use client';

import { useCallback, useEffect, useState } from 'react';
import { getErrorMessage } from '@/lib/api-client';
import { documentService } from '@/services/document.service';
import type { DocumentList } from '@/types';

/** Loads a page of documents and keeps polling while any of them is still being processed. */
export function useDocuments({ page = 1, limit = 10, pollMs = 3000 } = {}) {
  const [data, setData] = useState<DocumentList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let cancelled = false; // ignore out-of-order responses
    documentService
      .list(page, limit)
      .then((d) => {
        if (cancelled) return;
        setData(d);
        setError(null);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(getErrorMessage(e));
      });
    return () => {
      cancelled = true;
    };
  }, [page, limit, tick]);

  const processing = data?.items.some((d) => d.status === 'PROCESSING') ?? false;
  useEffect(() => {
    if (!processing) return;
    const id = setInterval(refresh, pollMs);
    return () => clearInterval(id);
  }, [processing, pollMs, refresh]);

  return { data, error, loading: !data && !error, refresh };
}
