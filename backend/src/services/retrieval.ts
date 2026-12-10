/** Composition root for the retrieval stack: wires config + embedder + LanceDB + MongoDB lookup. */
import { createLanceStore } from '../config/lancedb';
import { env } from '../config/env';
import { createChatService, createLlmClient } from './chat.service';
import { mongoChatStore } from './chat.store';
import { createEmbeddingService } from './embedding.service';
import { mongoDocumentLookup } from './searchableDocuments';
import { createVectorService } from './vector.service';

export const embeddingService = createEmbeddingService({
  baseUrl: env.EMBEDDING_BASE_URL,
  apiKey: env.EMBEDDING_API_KEY,
  model: env.EMBEDDING_MODEL,
  dimensions: env.EMBEDDING_DIMENSIONS,
  batchSize: env.EMBEDDING_BATCH_SIZE,
  timeoutMs: env.EMBEDDING_TIMEOUT_MS,
});

export const lanceStore = createLanceStore({
  uri: env.lancedbUri,
  tableName: env.LANCEDB_TABLE,
  dimensions: env.EMBEDDING_DIMENSIONS,
});

export const vectorService = createVectorService({
  embedder: embeddingService,
  store: lanceStore,
  documents: mongoDocumentLookup,
  vectorIndexMinRows: env.LANCEDB_VECTOR_INDEX_MIN_ROWS,
});

export const llmClient = createLlmClient({
  baseUrl: env.LLM_BASE_URL,
  apiKey: env.LLM_API_KEY,
  model: env.LLM_MODEL,
  maxTokens: env.LLM_MAX_TOKENS,
  timeoutMs: env.LLM_TIMEOUT_MS,
  jsonMode: env.LLM_JSON_MODE === 'true',
  reasoningEffort: env.LLM_REASONING_EFFORT,
});

export const chatService = createChatService({
  llm: llmClient,
  store: mongoChatStore,
  retrieve: (userId, question, options) => vectorService.search(userId, question, options),
  historyMessages: env.CHAT_HISTORY_MESSAGES,
  minScore: env.CHAT_MIN_SCORE,
});
