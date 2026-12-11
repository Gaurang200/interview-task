import { logger } from '../utils/logger';
import { VectorError } from '../utils/vectorErrors';

export interface Embedder {
  readonly model: string;
  /** Output size every returned vector must have. */
  readonly dimensions: number;
  embedTexts(texts: string[]): Promise<number[][]>;
  embedQuery(text: string): Promise<number[]>;
}

export interface EmbeddingConfig {
  baseUrl: string;
  apiKey?: string;
  model: string;
  dimensions: number;
  batchSize: number;
  timeoutMs: number;
  maxRetries?: number;
  fetchImpl?: typeof fetch;
}

const RETRYABLE = new Set([408, 429, 500, 502, 503, 504]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Embedder for any OpenAI-compatible `POST {baseUrl}/embeddings` endpoint.
 * Validates count and dimension of every vector so a wrong model/config can never reach the vector store.
 */
export function createEmbeddingService(cfg: EmbeddingConfig): Embedder {
  const doFetch = cfg.fetchImpl ?? fetch;
  const maxRetries = cfg.maxRetries ?? 3;

  async function requestBatch(batch: string[]): Promise<number[][]> {
    if (!cfg.apiKey) {
      throw new VectorError('EMBEDDING_NOT_CONFIGURED', 'Embedding provider is not configured (EMBEDDING_API_KEY is missing)');
    }
    let lastError = 'unknown error';
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (attempt > 0) await sleep(Math.min(250 * 2 ** (attempt - 1), 4000));
      let res: Response;
      try {
        res = await doFetch(`${cfg.baseUrl.replace(/\/+$/, '')}/embeddings`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.apiKey}` },
          body: JSON.stringify({ model: cfg.model, input: batch, dimensions: cfg.dimensions, encoding_format: 'float' }),
          signal: AbortSignal.timeout(cfg.timeoutMs),
        });
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err); // network error / timeout: retry
        continue;
      }
      if (!res.ok) {
        lastError = `HTTP ${res.status}`;
        if (RETRYABLE.has(res.status)) continue;
        throw new VectorError('EMBEDDING_PROVIDER_ERROR', `Embedding provider rejected the request (${lastError})`, 502);
      }
      const body = (await res.json()) as { data?: { index?: number; embedding?: unknown }[] };
      return parseResponse(body, batch.length);
    }
    logger.error(`Embedding request failed after retries: ${lastError}`);
    throw new VectorError('EMBEDDING_PROVIDER_ERROR', `Embedding provider is unavailable (${lastError})`, 502);
  }

  function parseResponse(body: { data?: { index?: number; embedding?: unknown }[] }, expected: number): number[][] {
    const data = body.data;
    if (!Array.isArray(data) || data.length !== expected) {
      throw new VectorError('EMBEDDING_PROVIDER_ERROR', `Embedding provider returned ${data?.length ?? 0} vectors for ${expected} inputs`, 502);
    }
    const ordered = [...data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    return ordered.map((item, i) => {
      const v = item.embedding;
      if (!Array.isArray(v) || !v.every((x) => typeof x === 'number' && Number.isFinite(x))) {
        throw new VectorError('EMBEDDING_PROVIDER_ERROR', `Embedding ${i} is not a numeric vector`, 502);
      }
      if (v.length !== cfg.dimensions) {
        throw new VectorError(
          'EMBEDDING_DIMENSION_MISMATCH',
          `Embedding model "${cfg.model}" returned ${v.length}-dimensional vectors but EMBEDDING_DIMENSIONS is ${cfg.dimensions}`,
          500,
        );
      }
      return v as number[];
    });
  }

  async function embedTexts(texts: string[]): Promise<number[][]> {
    if (texts.some((t) => t.trim().length === 0)) throw new RangeError('Cannot embed empty text');
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += cfg.batchSize) {
      out.push(...(await requestBatch(texts.slice(i, i + cfg.batchSize))));
    }
    return out;
  }

  return {
    model: cfg.model,
    dimensions: cfg.dimensions,
    embedTexts,
    async embedQuery(text) {
      const [vector] = await embedTexts([text]);
      return vector as number[];
    },
  };
}
