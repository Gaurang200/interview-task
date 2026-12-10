/** Composition root: wires config, embedder, LanceDB, MongoDB and every service together (the only env-aware module). */
import { createLanceStore } from '../config/lancedb';
import { env } from '../config/env';
import { createChatService, createLlmClient } from './chat.service';
import { createDocumentService } from './document.service';
import { createExtractionService } from './extraction.service';
import { createMaintenanceService } from './maintenance.service';
import { createVersionDataPurger } from './versionData';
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

export const versionDataPurger = createVersionDataPurger(vectorService);

export const documentService = createDocumentService({
  purger: versionDataPurger,
  maxVersions: env.MAX_DOCUMENT_VERSIONS,
});

export const extractionService = createExtractionService({
  vector: vectorService,
  purger: versionDataPurger,
  embeddingModel: embeddingService.model,
});

export const maintenanceService = createMaintenanceService({
  documents: documentService,
  extraction: extractionService,
  orphanGraceMs: env.ORPHAN_FILE_GRACE_MS,
  staleProcessingMs: env.PROCESSING_STALE_MS,
});
