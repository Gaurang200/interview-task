import type { Types } from 'mongoose';

/** Row stored in the LanceDB chunk table. MongoDB stays the source of truth for all metadata. */
export interface VectorRecord {
  /** Deterministic: `${documentId}:${documentVersion}:${chunkIndex}` (makes re-indexing idempotent). */
  id: string;
  chunkId: string;
  documentId: string;
  userId: string;
  documentVersion: number;
  chunkIndex: number;
  /** First page of the chunk (citation). */
  pageNumber: number;
  /** Last page of the chunk; equals pageNumber for single-page chunks. */
  pageEnd: number;
  content: string;
  vector: number[];
}

/** A document the user may currently search: owned, extraction COMPLETED, at its active version. */
export interface SearchableDocument {
  documentId: string;
  documentName: string;
  /** The currently active version. Only vectors with this version may be returned. */
  version: number;
}

export interface SearchOptions {
  /** Optionally narrow the search to some of the user's own documents. */
  documentIds?: string[];
}

export interface SearchResult {
  chunkId: string;
  documentId: string;
  documentName: string;
  content: string;
  pageNumber: number;
  pageEnd: number;
  documentVersion: number;
  /**
   * Cosine similarity = 1 - cosineDistance. Range [-1, 1]; for typical text embeddings 0..1.
   * Higher is more similar. NOT a probability or percentage.
   */
  score: number;
  /** Raw LanceDB cosine distance, range [0, 2]. Lower is more similar. */
  distance: number;
}

/** Looks up what a user may search, always from MongoDB (the authority on ownership/status/version). */
export interface DocumentLookup {
  findSearchable(userId: Types.ObjectId | string, documentIds?: string[]): Promise<SearchableDocument[]>;
}

export const SEARCH_TOP_K = 5;
