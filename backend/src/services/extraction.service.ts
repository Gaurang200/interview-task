import fs from 'fs/promises';
import { Types } from 'mongoose';
import { DocumentModel, DocumentPage, type DocumentDoc } from '../models';
import type { ExtractedPage, ExtractionSummary } from '../types';
import { AppError } from '../utils/AppError';
import { ExtractionError } from '../utils/ExtractionError';
import { logger } from '../utils/logger';
import { resolveStoredPath } from '../utils/storage';
import type { ListPagesQuery } from '../validators/document.validator';
import { chunkService } from './chunk.service';
import { embeddingService, vectorService } from './retrieval';
import { pdfService } from './pdf.service';
import { textService } from './text.service';

async function savePages(doc: DocumentDoc, pages: ExtractedPage[]): Promise<void> {
  await DocumentPage.insertMany(
    pages.map((p) => ({ ...p, documentId: doc._id, userId: doc.userId })),
    { ordered: true },
  );
}

async function runExtraction(doc: DocumentDoc): Promise<ExtractionSummary> {
  let buffer: Buffer;
  try {
    buffer = await fs.readFile(resolveStoredPath(doc.storedName));
  } catch {
    throw new ExtractionError('FILE_MISSING', 'Stored file could not be read');
  }

  if (doc.mimeType === 'application/pdf') {
    // Pages are persisted per batch, so long PDFs stream into MongoDB instead of accumulating in memory.
    const { pages: _ignored, ...summary } = await pdfService.extract(buffer, {
      onBatch: (pages) => savePages(doc, pages),
    });
    return summary;
  }
  if (doc.mimeType === 'text/plain') {
    const { pages, ...summary } = textService.extract(buffer);
    await savePages(doc, pages);
    return summary;
  }
  throw new ExtractionError('UNSUPPORTED_TYPE', `Unsupported file type: ${doc.mimeType}`);
}

/** Embed chunks into LanceDB. Failure fails the extraction: COMPLETED must imply "searchable". */
async function indexVectors(doc: DocumentDoc): Promise<number> {
  try {
    return await vectorService.indexChunks(
      { documentId: doc.id, userId: String(doc.userId), version: doc.version },
      chunkService.streamForDocument(doc),
    );
  } catch (err) {
    throw new ExtractionError('INDEXING_FAILED', `Embedding/indexing failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** Runs in the background; never throws. Persists the outcome on the document. */
async function processDocument(doc: DocumentDoc): Promise<void> {
  const startedAt = Date.now();
  try {
    const summary = await runExtraction(doc);
    // COMPLETED means text AND chunks are ready, so RAG never sees a half-processed document.
    const chunkCount = await chunkService.generateForDocument(doc);
    const vectorCount = await indexVectors(doc);
    await DocumentModel.updateOne(
      { _id: doc._id },
      {
        status: 'COMPLETED',
        extraction: { ...summary, chunkCount, vectorCount, embeddingModel: embeddingService.model, startedAt: new Date(startedAt), completedAt: new Date(), durationMs: Date.now() - startedAt },
      },
    );
  } catch (err) {
    const known = err instanceof ExtractionError;
    if (!known) logger.error(`Extraction crashed for document ${doc.id}`, err);
    // No partial text is kept for a failed extraction.
    await DocumentPage.deleteMany({ documentId: doc._id }).catch(() => undefined);
    await chunkService.deleteForDocument(doc.userId, doc._id).catch(() => undefined);
    await vectorService.deleteDocument(doc.id).catch((e: unknown) => logger.warn(`Vector cleanup failed for ${doc.id}`, e));
    await DocumentModel.updateOne(
      { _id: doc._id },
      {
        status: 'FAILED',
        extraction: {
          errorCode: known ? err.code : 'INTERNAL_ERROR',
          errorMessage: known ? err.message : 'Unexpected error during extraction',
          startedAt: new Date(startedAt),
          completedAt: new Date(),
          durationMs: Date.now() - startedAt,
        },
      },
    ).catch((e) => logger.error('Failed to record extraction failure', e));
  }
}

export const extractionService = {
  /** Atomically moves UPLOADED/FAILED -> PROCESSING (so only one run can win) and starts work in the background. */
  async start(userId: Types.ObjectId, id: string): Promise<DocumentDoc> {
    const doc = await DocumentModel.findOneAndUpdate(
      { _id: id, userId, status: { $in: ['UPLOADED', 'FAILED'] } },
      { status: 'PROCESSING', extraction: { startedAt: new Date() } },
      { new: true },
    );
    if (!doc) {
      const existing = await DocumentModel.findOne({ _id: id, userId });
      if (!existing) throw new AppError('Document not found', 404);
      throw new AppError(
        existing.status === 'PROCESSING' ? 'Extraction already in progress' : 'Document already extracted',
        409,
      );
    }
    await DocumentPage.deleteMany({ documentId: doc._id }); // clear leftovers from earlier failed runs
    await chunkService.deleteForDocument(doc.userId, doc._id);
    await vectorService.deleteDocument(doc.id).catch((e: unknown) => logger.warn(`Vector cleanup failed for ${doc.id}`, e));
    void processDocument(doc);
    return doc;
  },

  /** Documents left in PROCESSING by a crash/restart can never finish; mark them failed. */
  async recoverInterrupted(): Promise<void> {
    const res = await DocumentModel.updateMany(
      { status: 'PROCESSING' },
      {
        status: 'FAILED',
        extraction: { errorCode: 'INTERRUPTED', errorMessage: 'Extraction was interrupted by a server restart; retry it' },
      },
    );
    if (res.modifiedCount > 0) logger.warn(`Marked ${res.modifiedCount} interrupted extraction(s) as FAILED`);
  },

  async assertCompleted(userId: Types.ObjectId, id: string): Promise<DocumentDoc> {
    const doc = await DocumentModel.findOne({ _id: id, userId });
    if (!doc) throw new AppError('Document not found', 404);
    if (doc.status !== 'COMPLETED') {
      throw new AppError(`Text is not available: document status is ${doc.status}`, 409, {
        status: doc.status,
        extraction: doc.extraction,
      });
    }
    return doc;
  },

  async listPages(userId: Types.ObjectId, id: string, { page, limit }: ListPagesQuery) {
    await extractionService.assertCompleted(userId, id);
    const filter = { documentId: id, userId };
    const [items, total] = await Promise.all([
      DocumentPage.find(filter)
        .sort({ pageNumber: 1 })
        .skip((page - 1) * limit)
        .limit(limit),
      DocumentPage.countDocuments(filter),
    ]);
    return { items, page, limit, total, totalPages: Math.ceil(total / limit) };
  },

  async getPage(userId: Types.ObjectId, id: string, pageNumber: number) {
    await extractionService.assertCompleted(userId, id);
    const page = await DocumentPage.findOne({ documentId: id, userId, pageNumber });
    if (!page) throw new AppError('Page not found', 404);
    return page;
  },
};
