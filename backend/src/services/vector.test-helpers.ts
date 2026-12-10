import fs from 'fs';
import os from 'os';
import path from 'path';
import { Types } from 'mongoose';
import { createLanceStore, type LanceStore } from '../config/lancedb';
import type { DocumentLookup, SearchableDocument } from '../types/vector.types';
import type { Embedder } from './embedding.service';
import { createVectorService, type IndexableChunk } from './vector.service';

export const DIM = 32;
export const newId = (): string => new Types.ObjectId().toString();

/** Deterministic bag-of-words embedder: texts sharing words get similar (cosine) vectors. No network. */
export function fakeEmbedder(dimensions = DIM, hooks: { onCall?: (texts: string[]) => void; failOnCall?: number } = {}): Embedder & { calls: number } {
  const embedder = {
    model: 'fake-bow',
    dimensions,
    calls: 0,
    async embedTexts(texts: string[]): Promise<number[][]> {
      embedder.calls++;
      hooks.onCall?.(texts);
      if (hooks.failOnCall === embedder.calls) throw new Error('simulated embedding outage');
      return texts.map((t) => {
        const v = new Array<number>(dimensions).fill(0);
        for (const word of t.toLowerCase().match(/[a-z]+/g) ?? []) {
          let h = 7;
          for (const ch of word) h = (h * 31 + ch.charCodeAt(0)) % 100003;
          v[h % dimensions] = (v[h % dimensions] as number) + 1;
        }
        const norm = Math.hypot(...v) || 1;
        return v.map((x) => x / norm);
      });
    },
    async embedQuery(text: string): Promise<number[]> {
      return (await embedder.embedTexts([text]))[0] as number[];
    },
  };
  return embedder;
}

/** In-memory stand-in for MongoDB: only owned + COMPLETED documents at their current version are searchable. */
export class FakeDocuments implements DocumentLookup {
  docs: Array<SearchableDocument & { userId: string; status: 'COMPLETED' | 'PROCESSING' }> = [];
  add(userId: string, name: string, version = 1, status: 'COMPLETED' | 'PROCESSING' = 'COMPLETED') {
    const doc = { documentId: newId(), documentName: name, version, userId, status };
    this.docs.push(doc);
    return doc;
  }
  /** Simulates the document being deleted from MongoDB. */
  remove(documentId: string) {
    this.docs = this.docs.filter((d) => d.documentId !== documentId);
  }
  async findSearchable(userId: string, documentIds?: string[]): Promise<SearchableDocument[]> {
    return this.docs
      .filter((d) => d.userId === String(userId) && d.status === 'COMPLETED' && (!documentIds || documentIds.includes(d.documentId)))
      .map(({ documentId, documentName, version }) => ({ documentId, documentName, version }));
  }
}

export const chunksOf = (texts: string[], page = (i: number) => i + 1): AsyncIterable<IndexableChunk> =>
  (async function* () {
    for (const [i, content] of texts.entries()) {
      yield { chunkId: newId(), chunkIndex: i, pageNumber: page(i), pageEnd: page(i), content };
    }
  })();

export function setup(opts: { dimensions?: number; embedder?: Embedder; uri?: string } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'viralens-lance-'));
  const dimensions = opts.dimensions ?? DIM;
  const store: LanceStore = createLanceStore({ uri: opts.uri ?? dir, tableName: 'chunk_vectors', dimensions });
  const embedder = opts.embedder ?? fakeEmbedder(dimensions);
  const documents = new FakeDocuments();
  const service = createVectorService({ embedder, store, documents });
  return {
    dir,
    store,
    embedder,
    documents,
    service,
    cleanup: () => {
      store.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}
