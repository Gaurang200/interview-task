import { Types } from 'mongoose';
import { Chunk, DocumentPage, type DocumentDoc } from '../models';
import { AppError } from '../utils/AppError';
import type { ListPagesQuery } from '../validators/document.validator';
import { chunkPages } from './chunking.service';

const INSERT_BATCH = 500;

export const chunkService = {
  /**
   * (Re)build chunks for the document's current version from its extracted pages.
   * userId always comes from the owning document, never from caller input or page rows.
   */
  async generateForDocument(doc: DocumentDoc): Promise<number> {
    const { _id: documentId, userId, version } = doc;
    const pages = await DocumentPage.find({ documentId, userId }).sort({ pageNumber: 1 }).lean();
    if (pages.some((p) => !p.userId.equals(userId))) {
      throw new Error(`Page ownership mismatch for document ${doc.id}`); // defence in depth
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

  async deleteForDocument(userId: Types.ObjectId, documentId: Types.ObjectId): Promise<void> {
    await Chunk.deleteMany({ documentId, userId });
  },

  async list(userId: Types.ObjectId, documentId: string, { page, limit }: ListPagesQuery) {
    const filter = { documentId, userId };
    const [items, total] = await Promise.all([
      Chunk.find(filter)
        .sort({ documentVersion: -1, chunkIndex: 1 })
        .skip((page - 1) * limit)
        .limit(limit),
      Chunk.countDocuments(filter),
    ]);
    if (total === 0) throw new AppError('No chunks found for this document', 404);
    return { items, page, limit, total, totalPages: Math.ceil(total / limit) };
  },
};
