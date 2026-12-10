export interface ApiResponse<T = unknown> {
  success: boolean;
  message?: string;
  data?: T;
  error?: { message: string; details?: unknown };
}

export interface HealthStatus {
  status: 'ok' | 'degraded';
  uptime: number;
  timestamp: string;
  environment: string;
  database: 'connected' | 'connecting' | 'disconnecting' | 'disconnected';
}

export interface ExtractedPage {
  pageNumber: number;
  text: string;
  /** Tables detected on this page: tables -> rows -> cells. */
  tables: string[][][];
  /** Non-whitespace character count. */
  charCount: number;
}

export type PageMode = 'native' | 'form-feed' | 'virtual';

export interface ExtractionSummary {
  method: 'pdf' | 'txt';
  pageMode: PageMode;
  pageCount: number;
  charCount: number;
  tableCount: number;
  /** Pages with (almost) no extractable text. */
  emptyPages: number[];
  warnings: string[];
}
