import { apiClient } from '@/lib/api-client';
import type { ApiSuccess, DocumentItem, DocumentList } from '@/types';

export type ProgressHandler = (percent: number) => void;

const multipart = (file: File, onProgress?: ProgressHandler) => {
  const body = new FormData();
  body.append('file', file);
  return {
    body,
    config: {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 0, // large uploads on slow links must not hit the default 30s cap
      onUploadProgress: (e: { loaded: number; total?: number }) => {
        if (e.total) onProgress?.(Math.round((e.loaded / e.total) * 100));
      },
    },
  };
};

export const documentService = {
  async list(page = 1, limit = 10): Promise<DocumentList> {
    const { data } = await apiClient.get<ApiSuccess<DocumentList>>('/documents', { params: { page, limit } });
    return data.data;
  },
  async upload(file: File, onProgress?: ProgressHandler): Promise<DocumentItem> {
    const { body, config } = multipart(file, onProgress);
    const { data } = await apiClient.post<ApiSuccess<{ document: DocumentItem }>>('/documents/upload', body, config);
    return data.data.document;
  },
  async uploadVersion(id: string, file: File, onProgress?: ProgressHandler): Promise<DocumentItem> {
    const { body, config } = multipart(file, onProgress);
    const { data } = await apiClient.post<ApiSuccess<{ document: DocumentItem }>>(`/documents/${id}/versions`, body, config);
    return data.data.document;
  },
  /** Starts background processing of the newest version (returns immediately; poll the list for the outcome). */
  async process(id: string): Promise<DocumentItem> {
    const { data } = await apiClient.post<ApiSuccess<{ document: DocumentItem }>>(`/documents/${id}/extract`);
    return data.data.document;
  },
  async remove(id: string): Promise<void> {
    await apiClient.delete(`/documents/${id}`);
  },
};
