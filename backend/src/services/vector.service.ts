import { col, lit, type Expr, type Table } from '@lancedb/lancedb';
import { ensureIndexes, type LanceStore } from '../config/lancedb';
import {
  SEARCH_TOP_K,
  type DocumentLookup,
  type SearchableDocument,
  type SearchOptions,
  type SearchResult,
  type VectorRecord,
} from '../types/vector.types';
import { logger } from '../utils/logger';
import { VectorError } from '../utils/vectorErrors';
import type { Embedder } from './embedding.service';

/** Cap on `documentId IN (...)` list size per LanceDB query; larger sets are split and merged. */
const MAX_IDS_PER_QUERY = 500;
/** Ask for extra candidates per refine step so ANN (quantised) distances are re-ranked with exact ones. */
const REFINE_FACTOR = 5;
const OBJECT_ID = /^[a-f0-9]{24}$/;
const RESULT_COLUMNS = ['chunkId', 'documentId', 'userId', 'documentVersion', 'chunkIndex', 'pageNumber', 'pageEnd', 'content', '_distance'];

export interface IndexableChunk {
  chunkId: string;
  chunkIndex: number;
  pageNumber: number;
  pageEnd: number;
  content: string;
}

export interface IndexTarget {
  documentId: string;
  userId: string;
  /** Version being indexed; becomes the only searchable version once indexing succeeds. */
  version: number;
}

export interface VectorServiceDeps {
  embedder: Embedder;
  store: LanceStore;
  documents: DocumentLookup;
  vectorIndexMinRows?: number;
}

/** Interpolated into delete predicates (LanceDB deletes take strings), so ids must be plain ObjectIds. */
function assertObjectId(value: string, what: string): string {
  if (!OBJECT_ID.test(value)) throw new RangeError(`${what} must be a 24-character hex ObjectId`);
  return value;
}

async function* inBatches<T>(source: AsyncIterable<T>, size: number): AsyncGenerator<T[]> {
  let batch: T[] = [];
  for await (const item of source) {
    batch.push(item);
    if (batch.length >= size) {
      yield batch;
      batch = [];
    }
  }
  if (batch.length > 0) yield batch;
}

/** Any non-VectorError coming out of LanceDB is reported as "store unavailable" (details are logged, not leaked). */
async function guarded<T>(op: () => Promise<T>): Promise<T> {
  try {
    return await op();
  } catch (err) {
    if (err instanceof VectorError) throw err;
    logger.error('LanceDB operation failed', err);
    throw new VectorError('VECTOR_STORE_UNAVAILABLE', 'Vector store is unavailable');
  }
}

export function createVectorService(deps: VectorServiceDeps) {
  const { embedder, store, documents } = deps;
  const indexMinRows = deps.vectorIndexMinRows ?? 65536;

  function assertDimensions(vector: number[], what: string): void {
    if (vector.length !== store.dimensions) {
      throw new VectorError(
        'EMBEDDING_DIMENSION_MISMATCH',
        `${what} has ${vector.length} dimensions but the vector table expects ${store.dimensions}`,
        500,
      );
    }
  }

  async function deleteRows(table: Table, predicate: string): Promise<void> {
    await guarded(() => table.delete(predicate));
  }

  return {
    /**
     * Embed and store a document's chunks. Idempotent: re-running replaces the same (document, version) rows.
     * Vectors are written only after their batch embedded successfully; on any failure every row written for
     * this version is removed, so a partial index is never left behind. Other versions are never touched here:
     * the previously active version must stay searchable until the new one is activated (see deleteVersionsBelow).
     */
    async indexChunks(target: IndexTarget, chunks: AsyncIterable<IndexableChunk>): Promise<number> {
      const documentId = assertObjectId(target.documentId, 'documentId');
      const userId = assertObjectId(target.userId, 'userId');
      if (embedder.dimensions !== store.dimensions) {
        throw new VectorError(
          'EMBEDDING_DIMENSION_MISMATCH',
          `Embedder produces ${embedder.dimensions}-dimensional vectors but the vector table expects ${store.dimensions}`,
          500,
        );
      }

      const table = await guarded(async () => (await store.getTable({ create: true })) as Table);
      const thisVersion = `documentId = '${documentId}' AND documentVersion = ${Number(target.version)}`;
      let inserted = 0;

      try {
        await deleteRows(table, thisVersion); // idempotency: clear rows from an earlier attempt
        for await (const batch of inBatches(chunks, 64)) {
          const vectors = await embedder.embedTexts(batch.map((c) => c.content));
          const rows: VectorRecord[] = batch.map((c, i) => {
            const vector = vectors[i] as number[];
            assertDimensions(vector, `Embedding for chunk ${c.chunkId}`);
            return {
              id: `${documentId}:${target.version}:${c.chunkIndex}`,
              chunkId: c.chunkId,
              documentId,
              userId,
              documentVersion: target.version,
              chunkIndex: c.chunkIndex,
              pageNumber: c.pageNumber,
              pageEnd: c.pageEnd,
              content: c.content,
              vector,
            };
          });
          await guarded(() => table.add(rows as unknown as Record<string, unknown>[]));
          inserted += rows.length;
        }
      } catch (err) {
        await table.delete(thisVersion).catch((e: unknown) => logger.error(`Rollback of vectors failed for ${documentId}`, e));
        throw err;
      }

      await ensureIndexes(table, indexMinRows);
      return inserted;
    },

    /** Remove the vectors of exactly one version. No-op when the table does not exist yet. */
    async deleteVersion(documentId: string, version: number): Promise<void> {
      const id = assertObjectId(documentId, 'documentId');
      await guarded(async () => {
        const table = await store.getTable({ create: false });
        if (table) await table.delete(`documentId = '${id}' AND documentVersion = ${Math.trunc(version)}`);
      });
    },

    /** Remove vectors of versions OLDER than `keepVersion`; newer (possibly in-progress) versions are untouched. */
    async deleteVersionsBelow(documentId: string, keepVersion: number): Promise<void> {
      const id = assertObjectId(documentId, 'documentId');
      await guarded(async () => {
        const table = await store.getTable({ create: false });
        if (table) await table.delete(`documentId = '${id}' AND documentVersion < ${Math.trunc(keepVersion)}`);
      });
    },

    /** Remove every vector of a document (all versions). No-op when the table does not exist yet. */
    async deleteDocument(documentId: string): Promise<void> {
      const id = assertObjectId(documentId, 'documentId');
      await guarded(async () => {
        const table = await store.getTable({ create: false });
        if (table) await table.delete(`documentId = '${id}'`);
      });
    },

    /**
     * Semantic search over the caller's own documents.
     *
     * Isolation layers (each sufficient on its own to stop cross-user leakage):
     *  1. MongoDB decides which (document, active version) pairs the user may search: owned + COMPLETED.
     *  2. The LanceDB prefilter pins `userId`, `documentVersion` and `documentId IN (...)` inside the vector query.
     *  3. Every returned row is re-checked against the MongoDB result before it is returned.
     */
    async search(userId: string, query: string, options: SearchOptions = {}): Promise<SearchResult[]> {
      const uid = assertObjectId(String(userId), 'userId');
      const text = query.trim();
      if (!text) throw new RangeError('query must not be empty');

      const searchable = await documents.findSearchable(uid, options.documentIds);
      if (searchable.length === 0) return []; // nothing to search: skip embedding cost and the vector store

      const queryVector = await embedder.embedQuery(text);
      assertDimensions(queryVector, 'Query embedding');

      const table = await guarded(() => store.getTable({ create: false }));
      if (!table) {
        throw new VectorError(
          'VECTOR_TABLE_MISSING',
          'The vector index has not been built yet. Documents must be (re)processed before they can be searched.',
        );
      }

      const byId = new Map<string, SearchableDocument>(searchable.map((d) => [d.documentId, d]));

      // Group by active version so each query is: userId = U AND documentVersion = v AND documentId IN (...)
      const groups = new Map<number, string[]>();
      for (const d of searchable) groups.set(d.version, [...(groups.get(d.version) ?? []), d.documentId]);

      const queries: Expr[] = [];
      for (const [version, ids] of groups) {
        for (let i = 0; i < ids.length; i += MAX_IDS_PER_QUERY) {
          queries.push(
            col('userId')
              .eq(lit(uid))
              .and(col('documentVersion').eq(lit(version)))
              .and(col('documentId').isIn(ids.slice(i, i + MAX_IDS_PER_QUERY).map((id) => lit(id)))),
          );
        }
      }

      const rows = (
        await Promise.all(
          queries.map((filter) =>
            guarded(() =>
              table
                .vectorSearch(queryVector)
                .distanceType('cosine') // LanceDB defaults to L2: always state the metric explicitly
                .refineFactor(REFINE_FACTOR) // exact distances even when an ANN index (quantised) exists
                .where(filter) // prefilter (LanceDB default): filters before the nearest-neighbour search
                .select(RESULT_COLUMNS)
                .limit(SEARCH_TOP_K)
                .toArray(),
            ),
          ),
        )
      ).flat() as Array<Record<string, unknown> & { _distance: number }>;

      const results: SearchResult[] = [];
      const seen = new Set<string>();
      for (const row of rows.sort((a, b) => a._distance - b._distance)) {
        const doc = byId.get(String(row.documentId));
        const chunkId = String(row.chunkId);
        // Layer 3: defence in depth. Should never trigger; if it does, drop the row and say so.
        if (!doc || row.userId !== uid || Number(row.documentVersion) !== doc.version) {
          logger.error(`Vector row failed ownership/version validation and was dropped (chunk ${chunkId})`);
          continue;
        }
        if (seen.has(chunkId)) continue;
        seen.add(chunkId);
        results.push({
          chunkId,
          documentId: doc.documentId,
          documentName: doc.documentName,
          content: String(row.content),
          pageNumber: Number(row.pageNumber),
          pageEnd: Number(row.pageEnd),
          documentVersion: doc.version,
          score: 1 - row._distance,
          distance: row._distance,
        });
        if (results.length === SEARCH_TOP_K) break;
      }
      return results;
    },
  };
}

export type VectorService = ReturnType<typeof createVectorService>;
