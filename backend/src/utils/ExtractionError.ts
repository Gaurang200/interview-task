export type ExtractionErrorCode =
  | 'SCANNED_PDF'
  | 'ENCRYPTED_PDF'
  | 'CORRUPT_PDF'
  | 'EMPTY_DOCUMENT'
  | 'TOO_MANY_PAGES'
  | 'TIMEOUT'
  | 'FILE_MISSING'
  | 'UNSUPPORTED_TYPE'
  | 'INDEXING_FAILED'
  | 'INTERRUPTED'
  | 'INTERNAL_ERROR';

/** Expected, user-explainable extraction failure (stored on the document, not thrown to clients). */
export class ExtractionError extends Error {
  constructor(
    public readonly code: ExtractionErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ExtractionError';
  }
}
