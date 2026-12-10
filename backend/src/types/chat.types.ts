import type { SearchResult } from './vector.types';

export type ChatRole = 'user' | 'assistant';

export interface AskInput {
  question: string;
  /** Continue an existing conversation (must belong to the caller). Omit to start a new one. */
  conversationId?: string;
  /** Optionally restrict retrieval to some of the caller's own documents. */
  documentIds?: string[];
}

export interface Citation {
  /** 1-based index into `sources` (the retrieved chunk the quote comes from). */
  source: number;
  documentId: string;
  documentName: string;
  documentVersion: number;
  chunkId: string;
  /** Exact page of the quote when it could be located, otherwise the first page of the source chunk. */
  pageNumber: number;
  /** Equals pageNumber for an exactly located quote; otherwise the last page of the source chunk. */
  pageEnd: number;
  /** Verbatim text from the document that supports the answer (verified against the retrieved text). */
  text: string;
}

/** Metadata (never content) for each chunk the LLM was shown. */
export interface SourceInfo {
  documentId: string;
  documentName: string;
  documentVersion: number;
  chunkId: string;
  pageNumber: number;
  pageEnd: number;
  score: number;
  cited: boolean;
}

export interface ChatAnswer {
  answer: string;
  conversationId: string;
  messageId: string;
  /** false when the answer is the standard "cannot find it in your documents" reply. */
  grounded: boolean;
  citations: Citation[];
  sources: SourceInfo[];
}

export interface StoredMessage {
  role: ChatRole;
  content: string;
}

/** All persistence the chat needs. Every method is scoped by userId; implemented on MongoDB in chat.store.ts. */
export interface ChatStore {
  conversationExists(userId: string, conversationId: string): Promise<boolean>;
  recentMessages(userId: string, conversationId: string, limit: number): Promise<StoredMessage[]>;
  /** Text of pages [from..to] of ONE version of a document owned by userId, used to pin a citation to an exact page. */
  pageTexts(userId: string, documentId: string, version: number, from: number, to: number): Promise<Array<{ pageNumber: number; text: string }>>;
  /** Creates the conversation when conversationId is undefined, then stores the question and answer. */
  saveExchange(input: {
    userId: string;
    conversationId?: string;
    question: string;
    answer: string;
    citations: Citation[];
    grounded: boolean;
    model: string;
  }): Promise<{ conversationId: string; messageId: string }>;
}

export type Retrieve = (
  userId: string,
  question: string,
  options: { documentIds?: string[] },
) => Promise<SearchResult[]>;
