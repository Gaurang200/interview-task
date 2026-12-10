import { Types } from 'mongoose';
import { Chunk, DocumentPage, type DocumentVersionDoc } from '../models';
import { AppError } from '../utils/AppError';
import type { ListPagesQuery } from '../validators/document.validator';
import { chunkPages } from './chunking.service';
import type { IndexableChunk } from './vector.service';

const INSERT_BATCH = 500;

export const chunkService = {
  /**
   * (Re)build chunks for ONE version from that version's extracted pages. Idempotent: existing chunks of the
   * same (document, version) are replaced; other versions are never read or modified.
   * userId always comes from the owning version record, never from caller input.
   */
  async generateForVersion(ver: DocumentVersionDoc): Promise<number> {
    const { documentId, userId, version } = ver;
    const pages = await DocumentPage.find({ documentId, userId, version }).sort({ pageNumber: 1 }).lean();
    if (pages.some((p) => !p.userId.equals(userId))) {
      throw new Error(`Page ownership mismatch for document ${String(documentId)}`); // defence in depth
    }

    const raw = chunkPages(pages);
    await Chunk.deleteMany({ documentId, userId, documentVersion: version });
    for (let i = 0; i < raw.length; i += INSERT_BATCH) {
      await Chunk.insertMany(
        raw.slice(i, i + INSERT_BATCH).map((c) => ({ ...c, documentId, userId, documentVersion: version })),
      );
    }
    return raw.length;
  },

  /** Stream one version's chunks in order (Mongo is the source of truth for chunk text). */
  async *streamForVersion(ver: DocumentVersionDoc): AsyncGenerator<IndexableChunk> {
    const cursor = Chunk.find({ documentId: ver.documentId, userId: ver.userId, documentVersion: ver.version })
      .sort({ chunkIndex: 1 })
      .lean()
      .cursor();
    for await (const c of cursor) {
      yield { chunkId: String(c._id), chunkIndex: c.chunkIndex, pageNumber: c.pageNumber, pageEnd: c.pageEnd, content: c.text };
    }
  },

  async list(userId: Types.ObjectId, documentId: string, version: number, { page, limit }: ListPagesQuery) {
    const filter = { documentId, userId, documentVersion: version };
    const [items, total] = await Promise.all([
      Chunk.find(filter)
        .sort({ chunkIndex: 1 })
        .skip((page - 1) * limit)
        .limit(limit),
      Chunk.countDocuments(filter),
    ]);
    if (total === 0) throw new AppError('No chunks found for this document', 404);
    return { items, page, limit, total, totalPages: Math.ceil(total / limit) };
  },
};
