import { AppError } from './AppError';

export type VectorErrorCode =
  | 'VECTOR_STORE_UNAVAILABLE'
  | 'VECTOR_TABLE_MISSING'
  | 'VECTOR_DIMENSION_MISMATCH'
  | 'EMBEDDING_NOT_CONFIGURED'
  | 'EMBEDDING_PROVIDER_ERROR'
  | 'EMBEDDING_DIMENSION_MISMATCH';

/** Application error for the retrieval stack, carrying a stable machine-readable code. */
export class VectorError extends AppError {
  constructor(code: VectorErrorCode, message: string, statusCode = 503) {
    super(message, statusCode, undefined, code);
    this.name = 'VectorError';
  }
}
