export interface User {
  id: string;
  name: string;
  email: string;
  createdAt: string;
  updatedAt: string;
}

export interface ApiSuccess<T> {
  success: true;
  message?: string;
  data: T;
}

export interface ApiErrorBody {
  success: false;
  error: {
    message: string;
    code?: string;
    details?: { path: string; message: string }[];
  };
}

export interface AuthPayload {
  user: User;
  accessToken: string;
}

export type DocumentStatus = 'UPLOADED' | 'PROCESSING' | 'COMPLETED' | 'FAILED';

export interface DocumentExtraction {
  pageCount?: number;
  chunkCount?: number;
  errorCode?: string;
  errorMessage?: string;
  warnings?: string[];
}

export interface DocumentVersion {
  version: number;
  originalName: string;
  mimeType: string;
  fileSize: number;
  status: DocumentStatus;
  extraction?: DocumentExtraction;
  uploadedAt: string;
  updatedAt: string;
  isActive: boolean;
}

export interface DocumentItem {
  id: string;
  originalName: string;
  /** Version currently used for answers; null until one finishes processing. */
  activeVersion: number | null;
  latestVersion: number;
  createdAt: string;
  updatedAt: string;
  /** Status of the newest version. */
  status: DocumentStatus;
  active: DocumentVersion | null;
  latest: DocumentVersion;
}

export interface DocumentList {
  items: DocumentItem[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}
